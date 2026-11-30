"""Build a replay for sim/ReplayWeek.t.sol from real data: one or more consecutive Monday-to-Monday weeks as one
continuous timeline. The three demo strategies' settings are derived once, from the 30 days of Chainlink history before
the first week, so nothing is fitted to the replay itself.

Inputs (data/):
    eth-usd-2026-09-26-to-11-30.csv            Chainlink ETH/USD rounds on Ethereum (script/data/fetch_chainlink.py)
    univ3-usdc-weth-500-<week>.csv             mainnet USDC/WETH 0.05% swaps, one file per week (script/data/fetch_swaps.py)
    univ3-usdc-weth-500-<week>.csv.blocks.csv  block timestamps every 1000 blocks, for interpolation

Outputs (data/), named <name> = run-<from> for several weeks, or <from> for one, unless --name gives it:
    replay-<name>.csv            timeline, one event per line in time order: t,kind,a,b,c,d
                                 kind 0: Chainlink round, a = ETH/USD answer (8 decimals)
                                 kind 1: mainnet swap, a = 1 if USDC went in (buying ETH) else 0,
                                         b = amount in (raw), c = mainnet pool liquidity after the swap,
                                         d = mainnet pool sqrtPriceX96 after the swap (WETH per USDC)
    replay-<name>-settings.json  start time and price, week boundaries, and each strategy setting with how it was derived

Usage: python3 -I script/data/build_replay.py --from 2026-10-26 --weeks 3
       python3 -I script/data/build_replay.py --from 2026-10-26 --weeks 5 --name run-2026-10-26-5w
       python3 -I script/data/build_replay.py --select

--select applies the week-selection rule and builds nothing: a sideways week is a full Monday-to-Monday week whose net
ETH move (Chainlink, start to end) is smaller than one day of ETH volatility measured over the 30 days before it. It
prints every full week in the history with its move and that volatility, and names the most recent sideways one. A
week is only tested when the history holds its whole 30-day window and the whole week, each to within an hour (the
feed updates at least hourly).
"""
USAGE = "build_replay.py --from <monday> [--weeks N] [--name <name>] | --select"


import bisect
import csv
import datetime
import json
import math
import os
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "data")
HISTORY = "eth-usd-2026-09-26-to-11-30.csv"
TICK_SPACING = 2
WEEK_SECONDS = 7 * 86400
HISTORY_DAYS = 30


def ticks_for(fraction):
    raw = math.log(1 + fraction) / math.log(1.0001)
    return int(round(raw / TICK_SPACING)) * TICK_SPACING


def load_rounds():
    rounds = [
        (int(r["updatedAt"]), int(r["answer"]), int(r["roundId"]))
        for r in csv.DictReader(open(os.path.join(ROOT, HISTORY)))
    ]
    rounds.sort(key=lambda r: (r[0], r[2]))
    return rounds


def daily_volatility(before, start):
    """Standard deviation of hourly log returns of the rounds in the 30 days before start, scaled to one day."""
    first = before[0][0]
    hourly, i = [], 0
    for t in range(first - first % 3600 + 3600, start + 1, 3600):
        while i + 1 < len(before) and before[i + 1][0] <= t:
            i += 1
        hourly.append(before[i][1])
    returns = [math.log(b / a) for a, b in zip(hourly, hourly[1:])]
    mean = sum(returns) / len(returns)
    return math.sqrt(sum((x - mean) ** 2 for x in returns) / (len(returns) - 1)) * math.sqrt(24)


def price_at(rounds, t):
    return [r for r in rounds if r[0] <= t][-1][1]


def select_week():
    rounds = load_rounds()
    lo, hi = rounds[0][0], rounds[-1][0]
    first_monday = lo - lo % 86400
    first_monday += (-(first_monday // 86400 + 3)) % 7 * 86400  # 1970-01-01 was a Thursday
    chosen = None
    print("week        net move   daily vol (30 days before)   verdict")
    for start in range(first_monday, hi, WEEK_SECONDS):
        day = datetime.datetime.fromtimestamp(start, datetime.UTC).date().isoformat()
        before = [r for r in rounds if start - HISTORY_DAYS * 86400 <= r[0] < start]
        if start + WEEK_SECONDS > hi + 3600:
            print(f"{day}  incomplete week, not tested")
        elif not before or before[0][0] > start - HISTORY_DAYS * 86400 + 3600:
            print(f"{day}  fewer than 30 days of history before it, not tested")
        else:
            move = price_at(rounds, start + WEEK_SECONDS) / price_at(rounds, start) - 1
            vol = daily_volatility(before, start)
            sideways = abs(move) < vol
            print(f"{day}  {move * 100:+7.2f}%   {vol * 100:6.3f}%                      {'sideways' if sideways else 'no'}")
            if sideways:
                chosen = day
    print(f"most recent sideways week: {chosen}" if chosen else "no sideways week in the history")


def main():
    args = sys.argv[1:]
    if args == ["--select"]:
        return select_week()
    if "--from" not in args:
        sys.exit(f"usage: {USAGE}")
    week = args[args.index("--from") + 1]
    weeks = int(args[args.index("--weeks") + 1]) if "--weeks" in args else 1
    name = f"run-{week}" if weeks > 1 else week
    if "--name" in args:
        name = args[args.index("--name") + 1]
    start = int(datetime.datetime.fromisoformat(week).replace(tzinfo=datetime.UTC).timestamp())
    boundaries = [start + k * WEEK_SECONDS for k in range(weeks + 1)]
    end = boundaries[-1]
    week_names = [
        datetime.datetime.fromtimestamp(b, datetime.UTC).date().isoformat() for b in boundaries[:-1]
    ]

    rounds = load_rounds()
    before = [r for r in rounds if start - HISTORY_DAYS * 86400 <= r[0] < start]
    daily_vol = daily_volatility(before, start)
    gaps = [b[0] - a[0] for a, b in zip(before, before[1:])]
    cooldown = round(sum(gaps) / len(gaps))

    def strategy(name, half_ticks, half_fraction, floor, royalty, why):
        h = half_ticks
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

    active_ticks = ticks_for(daily_vol)
    calm_ticks = ticks_for(daily_vol * math.sqrt(7))
    # A band's width grows with the square root of the time it covers, so the middle of one day and one week is the
    # geometric mean of the two widths, taken as the even number of ticks at or below it (the same rule as the app's
    # Balanced preset, app/src/lib/rules-form.ts). Floor and royalty are the midpoints of the other two's.
    balanced_ticks = int(math.sqrt(active_ticks * calm_ticks) // TICK_SPACING) * TICK_SPACING

    settings = {
        "name": name,
        "week": week,
        "weekStarts": boundaries,
        "startTime": start,
        "startPrice": before[-1][1],
        "dailyVolatility": daily_vol,
        "meanChainlinkUpdateSeconds": cooldown,
        "source": f"hourly log returns of Chainlink ETH/USD on Ethereum over the {HISTORY_DAYS} days before {week}; "
        "the feed moves in 0.5% steps or hourly, so this staircase understates market volatility somewhat",
        "strategies": [
            strategy("Active ETH", active_ticks, daily_vol, 100_000, 200_000, "range +-1 day of volatility"),
            strategy("Balanced ETH", balanced_ticks, daily_vol * 7**0.25, 175_000, 150_000, "range = geometric mean of the other two"),
            strategy("Steady ETH", calm_ticks, daily_vol * math.sqrt(7), 250_000, 100_000, "range +-1 week of volatility"),
        ],
        "notes": [
            "trigger = half the range width: re-centre when the price reaches the range edge",
            "cooldown = mean interval between Chainlink updates in the history window",
            "maxRebalancesPerDay = ceil(expected band exits per day) = ceil(vol^2 / halfWidth^2)",
            "floor and royalty values only make the strategies differ (design doc, Demo strategies); Balanced takes the midpoints",
            "keeperShareE6 is set by script/data/calibrate_keeper.py from a first replay pass: the share of fees the "
            "week's rebalances cost in gas at Unichain's base fee",
        ],
    }

    events = [(t, 0, rid, a, 0, 0, 0) for t, a, rid in rounds if start <= t < end]
    seq = 0
    last_t = 0
    for wk in week_names:
        swaps_file = os.path.join(ROOT, f"univ3-usdc-weth-500-{wk}.csv")
        stamps = [(int(r["block"]), int(r["timestamp"])) for r in csv.DictReader(open(swaps_file + ".blocks.csv"))]
        blocks = [b for b, _ in stamps]

        def block_time(b):
            k = max(0, min(bisect.bisect_right(blocks, b) - 1, len(stamps) - 2))
            (b0, t0), (b1, t1) = stamps[k], stamps[k + 1]
            return t0 + (t1 - t0) * (b - b0) // (b1 - b0)

        swaps = sorted(csv.DictReader(open(swaps_file)), key=lambda s: (int(s["block"]), int(s["logIndex"])))
        per_block = {}
        for s in swaps:
            per_block[int(s["block"])] = per_block.get(int(s["block"]), 0) + 1
        seen = {}
        for s in swaps:
            seq += 1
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
    with open(os.path.join(ROOT, f"replay-{name}.csv"), "w") as f:
        for t, kind, _idx, a, b, c, d in events:
            f.write(f"{t},{kind},{a},{b},{c},{d}\n")
    with open(os.path.join(ROOT, f"replay-{name}-settings.json"), "w") as f:
        json.dump(settings, f, indent=2)
    print(f"{name}: {len(events)} events, daily vol {daily_vol * 100:.3f}%, cooldown {cooldown}s")
    for s in settings["strategies"]:
        print(f"  {s['name']}: halfWidth {s['halfWidth']}, maxRebalancesPerDay {s['maxRebalancesPerDay']}")


if __name__ == "__main__":
    main()
