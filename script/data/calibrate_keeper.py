"""Set each demo strategy's keeper share from a first replay pass, as the design doc specifies: the share of fees that
the replay's rebalances cost in gas at Unichain's base fee, rounded up to a whole millionth.

Run after a replay with keeperShareE6 = 0, then replay again (the name is run-<from> for a multi-week run):
    python3 -I script/data/calibrate_keeper.py run-2026-10-26
"""

import json
import math
import os
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..", "..")


def main():
    week = sys.argv[1]  # the replay's name, as build_replay.py prints it
    settings_path = os.path.join(ROOT, "data", f"replay-{week}-settings.json")
    result = json.load(open(os.path.join(ROOT, "out-sim", f"replay-{week}.json")))
    settings = json.load(open(settings_path))
    # USDC raw units per wei at the replay's last price (Chainlink answer has 8 decimals; USDC 6; ETH 18).
    usdc_per_wei = result["oracle"][-1] / 1e8 * 1e6 / 1e18
    for s in settings["strategies"]:
        r = result[s["name"]]
        cost = r["pokeGas"] * result["baseFee"] * usdc_per_wei
        share = math.ceil(cost / r["strategyFees"] * 1e6) if r["strategyFees"] else 0
        s["keeperShareE6"] = share
        print(f"{s['name']}: {r['rebalances']} rebalances, {r['pokeGas']} gas, cost {cost / 1e6:.6f} USDC, "
              f"fees {r['strategyFees'] / 1e6:.2f} USDC -> keeperShareE6 {share}")
    json.dump(settings, open(settings_path, "w"), indent=2)


if __name__ == "__main__":
    main()
