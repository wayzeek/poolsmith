"""Fetch every Chainlink ETH/USD round on Ethereum mainnet between two timestamps into a CSV.

The demo replays this real price path; nothing in it is chosen by outcome. Usage:
    python3 -I script/data/fetch_chainlink.py <rpc-url> <start-unix> <end-unix> <out.csv>
"""

import json
import sys
import time
import urllib.error
import urllib.request

FEED = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419"  # ETH / USD, 8 decimals
LATEST = "0xfeaf968c"  # latestRoundData()
GET_ROUND = "0x9a6fc8f5"  # getRoundData(uint80)


def rpc(url, calls):
    body = json.dumps(
        [
            {"jsonrpc": "2.0", "id": i, "method": "eth_call", "params": [{"to": FEED, "data": d}, "latest"]}
            for i, d in enumerate(calls)
        ]
    ).encode()
    req = urllib.request.Request(url, body, {"Content-Type": "application/json", "User-Agent": "poolsmith-data"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                out = sorted(json.load(resp), key=lambda r: r["id"])
            for r in out:
                if "error" in r:
                    raise RuntimeError(f"RPC error on batch item {r['id']}: {r['error']}")
            return [r["result"] for r in out]
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 5:
                raise
            time.sleep(2**attempt)


def decode(word_hex):
    raw = bytes.fromhex(word_hex[2:])
    words = [int.from_bytes(raw[i : i + 32], "big") for i in range(0, len(raw), 32)]
    round_id, answer, _started, updated, _answered = words
    if answer >= 1 << 255:
        answer -= 1 << 256
    return round_id, answer, updated


def main():
    url, start, end, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    latest_id, _, _ = decode(rpc(url, [LATEST])[0])
    phase, agg_round = latest_id >> 64, latest_id & ((1 << 64) - 1)
    rows = []
    cursor = agg_round
    while cursor > 0:
        ids = [(phase << 64) | r for r in range(cursor, max(cursor - 50, 0), -1)]
        results = rpc(url, [GET_ROUND + i.to_bytes(32, "big").hex() for i in ids])
        stop = False
        for res in results:
            if res == "0x":
                stop = True  # before the first round of this phase
                break
            round_id, answer, updated = decode(res)
            if updated == 0 or updated < start:
                stop = True
                break
            if updated <= end:
                rows.append((updated, answer, round_id))
        if stop:
            break
        cursor -= 50
    rows.sort(key=lambda r: (r[0], r[2]))
    with open(out, "w") as f:
        f.write("updatedAt,answer,roundId\n")
        for updated, answer, round_id in rows:
            f.write(f"{updated},{answer},{round_id}\n")
    print(f"{len(rows)} rounds from {rows[0][0]} to {rows[-1][0]}")


if __name__ == "__main__":
    main()
