"""Build one replay week for sim/ReplayWeek.t.sol from real data, and derive the demo strategies' settings from the
30 days of Chainlink history before that week, so nothing is fitted to the replay itself.

Inputs (data/):
    eth-usd-2026-10-03-to-11-16.csv            Chainlink ETH/USD rounds on Ethereum (script/data/fetch_chainlink.py)
    univ3-usdc-weth-500-<week>.csv             mainnet USDC/WETH 0.05% swaps (script/data/fetch_swaps.py)
    univ3-usdc-weth-500-<week>.csv.blocks.csv  block timestamps every 1000 blocks, for interpolation

Outputs (data/):
    replay-<week>.csv            timeline, one event per line in time order: t,kind,a,b,c,d
                                 kind 0: Chainlink round, a = ETH/USD answer (8 decimals)
                                 kind 1: mainnet swap, a = 1 if USDC went in (buying ETH) else 0,
                                         b = amount in (raw), c = mainnet pool liquidity after the swap,
                                         d = mainnet pool sqrtPriceX96 after the swap (WETH per USDC)
    replay-<week>-settings.json  start time and price, and each strategy setting with how it was derived

Usage: python3 -I script/data/build_replay.py 2026-11-09
"""

import bisect
import csv
import datetime
import json
import math
import os
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "data")
HISTORY = "eth-usd-2026-10-03-to-11-16.csv"
TICK_SPACING = 2
WEEK_SECONDS = 7 * 86400
HISTORY_DAYS = 30


def ticks_for(fraction):
    raw = math.log(1 + fraction) / math.log(1.0001)
    return int(round(raw / TICK_SPACING)) * TICK_SPACING


def main():
    week = sys.argv[1]
    start = int(datetime.datetime.fromisoformat(week).replace(tzinfo=datetime.UTC).timestamp())
    end = start + WEEK_SECONDS

    rounds = [
        (int(r["updatedAt"]), int(r["answer"]), int(r["roundId"]))
        for r in csv.DictReader(open(os.path.join(ROOT, HISTORY)))
    ]
    rounds.sort(key=lambda r: (r[0], r[2]))
    before = [r for r in rounds if start - HISTORY_DAYS * 86400 <= r[0] < start]
    first = before[0][0]
    hourly, i = [], 0
    for t in range(first - first % 3600 + 3600, start + 1, 3600):
        while i + 1 < len(before) and before[i + 1][0] <= t:
            i += 1
        hourly.append(before[i][1])
    returns = [math.log(b / a) for a, b in zip(hourly, hourly[1:])]
    mean = sum(returns) / len(returns)
    daily_vol = math.sqrt(sum((x - mean) ** 2 for x in returns) / (len(returns) - 1)) * math.sqrt(24)
    gaps = [b[0] - a[0] for a, b in zip(before, before[1:])]
    cooldown = round(sum(gaps) / len(gaps))

    def strategy(name, half_fraction, floor, royalty, why):
        h = ticks_for(half_fraction)
        per_day = max(1, math.ceil(daily_vol**2 / half_fraction**2))
        return {
            "name": name,
            "halfWidth": h,
            "trigger": h,
            "cooldown": cooldown,
            "maxRebalancesPerDay": per_day,
            "floorShareE6": floor,
            "royaltyE6": royalty,
            "keeperShareE6": 0,
            "why": why,
        }

    settings = {
        "week": week,
        "startTime": start,
        "startPrice": before[-1][1],
        "dailyVolatility": daily_vol,
        "meanChainlinkUpdateSeconds": cooldown,
        "source": f"hourly log returns of Chainlink ETH/USD on Ethereum over the {HISTORY_DAYS} days before {week}; "
        "the feed moves in 0.5% steps or hourly, so this staircase understates market volatility somewhat",
        "strategies": [
            strategy("Active ETH", daily_vol, 100_000, 200_000, "range +-1 day of volatility"),
            strategy("Steady ETH", daily_vol * math.sqrt(7), 250_000, 100_000, "range +-1 week of volatility"),
        ],
        "notes": [
            "trigger = half the range width: re-centre when the price reaches the range edge",
            "cooldown = mean interval between Chainlink updates in the history window",
            "maxRebalancesPerDay = ceil(expected band exits per day) = ceil(vol^2 / halfWidth^2)",
            "floor and royalty values only make the two strategies differ (design doc, Demo strategies)",
            "keeperShareE6 is set by script/data/calibrate_keeper.py from a first replay pass: the share of fees the "
            "week's rebalances cost in gas at Unichain's base fee",
        ],
    }

    swaps_file = os.path.join(ROOT, f"univ3-usdc-weth-500-{week}.csv")
    stamps = [(int(r["block"]), int(r["timestamp"])) for r in csv.DictReader(open(swaps_file + ".blocks.csv"))]
    blocks = [b for b, _ in stamps]

    def block_time(b):
        k = max(0, min(bisect.bisect_right(blocks, b) - 1, len(stamps) - 2))
        (b0, t0), (b1, t1) = stamps[k], stamps[k + 1]
        return t0 + (t1 - t0) * (b - b0) // (b1 - b0)

    events = [(t, 0, rid, a, 0, 0, 0) for t, a, rid in rounds if start <= t < end]
    swaps = sorted(csv.DictReader(open(swaps_file)), key=lambda s: (int(s["block"]), int(s["logIndex"])))
    per_block = {}
    for s in swaps:
        per_block[int(s["block"])] = per_block.get(int(s["block"]), 0) + 1
    seen = {}
    last_t = 0
    for seq, s in enumerate(swaps):
        b = int(s["block"])
        # Spread a mainnet block's swaps over its 12 seconds, so Unichain's 1 s blocks do not see them all at once,
        # and never let time run backwards: swaps must replay in mainnet order, since each carries the price after it.
        k = seen.get(b, 0)
        seen[b] = k + 1
        t = max(block_time(b) + 12 * k // per_block[b], last_t)
        last_t = t
        usdc, weth = int(s["amountUsdc"]), int(s["amountWeth"])
        usdc_in = usdc > 0
        amount_in = usdc if usdc_in else weth
        if amount_in <= 0:
            continue
        events.append((t, 1, seq, 1 if usdc_in else 0, amount_in, int(s["liquidity"]), int(s["sqrtPriceX96"])))
    # Rounds before swaps within a second; swaps in mainnet order (seq); rounds in round order (round id).
    events.sort(key=lambda e: (e[0], e[1], e[2]))
    with open(os.path.join(ROOT, f"replay-{week}.csv"), "w") as f:
        for t, kind, _idx, a, b, c, d in events:
            f.write(f"{t},{kind},{a},{b},{c},{d}\n")
    with open(os.path.join(ROOT, f"replay-{week}-settings.json"), "w") as f:
        json.dump(settings, f, indent=2)
    print(f"{week}: {len(events)} events, daily vol {daily_vol * 100:.3f}%, cooldown {cooldown}s")
    for s in settings["strategies"]:
        print(f"  {s['name']}: halfWidth {s['halfWidth']}, maxRebalancesPerDay {s['maxRebalancesPerDay']}")


if __name__ == "__main__":
    main()
