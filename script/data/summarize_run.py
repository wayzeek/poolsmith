"""Add a per-week and whole-run summary to the sim's output for a multi-week run, and print it as tables.

The sim records, for each strategy, the depositor's exit value (before royalty), the holding benchmark, the fees the
strategy has earned and its rebalance count at every week boundary. This turns those into what the demo shows:

    moneyChange     change in the depositor's dollar value over the week (start of week to end of week)
    vsHoldingUsd    that change minus the change in the holding benchmark over the same week, in dollars
    vsHoldingPct    the depositor's value at the end of the week divided by what holding would be worth then,
                    relative to the same ratio at the start of the week, minus one: (1 + the depositor's return) /
                    (1 + the holder's return) - 1. Over the whole run this is exit value over holding value, minus
                    one, since the two start equal
    fees            fees the depositor's share of the strategy earned, valued at the oracle price when collected
                    (the sim's exit counts fees not yet collected)

Usage: python3 -I script/data/summarize_run.py run-2026-10-26
"""

import json
import os
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
NAMES = ["Active ETH", "Balanced ETH", "Steady ETH"]


def main():
    name = sys.argv[1]
    path = os.path.join(ROOT, "out-sim", f"replay-{name}.json")
    result = json.load(open(path))
    starts = result["weekStarts"]
    t0 = result["times"][0]
    price = lambda t: result["oracle"][min((t - t0) // 3600, len(result["oracle"]) - 1)] / 1e8
    prices = [price(t) for t in starts]
    summary = {
        "weekStarts": starts,
        "ethPrice": prices,
        "ethMovePct": [(b / a - 1) * 100 for a, b in zip(prices, prices[1:])] + [(prices[-1] / prices[0] - 1) * 100],
        "unit": "USDC (dollars) except percentages",
        "strategies": {},
    }
    for n in NAMES:
        r = result[n]
        g, h, f, k = (r[x] for x in ("boundaryGross", "boundaryHold", "boundaryFees", "boundaryRebalances"))
        share = r["bobShares"] / r["totalShares"]
        rows = []
        for i in range(len(g) - 1):
            rows.append(row(g[i], g[i + 1], h[i], h[i + 1], (f[i + 1] - f[i]) * share, k[i + 1] - k[i]))
        total = row(g[0], g[-1], h[0], h[-1], (f[-1] - f[0]) * share, k[-1] - k[0])
        summary["strategies"][n] = {"weeks": rows, "total": total, "royalty": r["royalty"] / 1e6}
    result["summary"] = summary
    json.dump(result, open(path, "w"))
    print("move% per week + total:", [round(x, 2) for x in summary["ethMovePct"]])
    for n, s in summary["strategies"].items():
        print(n, "royalty", s["royalty"])
        for label, w in [*(("week %d" % (i + 1), w) for i, w in enumerate(s["weeks"])), ("total", s["total"])]:
            print(f"  {label:7} fees ${w['fees']:>8,.0f}  rebal {w['rebalances']:>2}  money {w['moneyChange']:>+9,.0f}"
                  f" ({w['moneyChangePct']:+.1f}%)  vs hold {w['vsHoldingPct']:+.1f}% ({w['vsHoldingUsd']:+,.0f})")


def row(g0, g1, h0, h1, fees, rebalances):
    return {
        "fees": fees / 1e6,
        "rebalances": rebalances,
        "moneyStart": g0 / 1e6,
        "moneyEnd": g1 / 1e6,
        "moneyChange": (g1 - g0) / 1e6,
        "moneyChangePct": (g1 / g0 - 1) * 100,
        "holdChange": (h1 - h0) / 1e6,
        "holdChangePct": (h1 / h0 - 1) * 100,
        "vsHoldingUsd": ((g1 - g0) - (h1 - h0)) / 1e6,
        "vsHoldingPct": ((g1 / g0) / (h1 / h0) - 1) * 100,
    }


if __name__ == "__main__":
    main()
