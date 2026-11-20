"""Fetch every Swap on Uniswap's mainnet USDC/WETH 0.05% v3 pool over a block range into a CSV.

Also writes <out>.blocks.csv with the timestamp of every 1000th block, so swap times can be interpolated (missed
slots make block times drift from 12 s per block over a week).

The demo replays this real flow in Poolsmith's pool, each swap scaled by the ratio of Poolsmith's active liquidity
to the mainnet pool's active liquidity at that swap (both recorded here), so it moves Poolsmith's price as much as
it moved the mainnet pool's. Usage:
    python3 -I script/data/fetch_swaps.py <rpc-url> <from-block> <to-block> <out.csv>
"""

import json
import sys
import time
import urllib.error
import urllib.request

POOL = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640"  # token0 USDC, token1 WETH, fee 500
# Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1,
#      uint160 sqrtPriceX96, uint128 liquidity, int24 tick)
SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"
CHUNK = 1000


def rpc(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(url, body, {"Content-Type": "application/json", "User-Agent": "poolsmith-data"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                out = json.load(resp)
            break
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 5:
                raise
            time.sleep(2**attempt)
    if "error" in out:
        raise RuntimeError(out["error"])
    return out["result"]


def signed(word):
    v = int(word, 16)
    return v - (1 << 256) if v >= 1 << 255 else v


def main():
    url, start, end, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    rows = []
    stamps = []
    block = start
    while block <= end:
        to = min(block + CHUNK - 1, end)
        stamps.append((block, int(rpc(url, "eth_getBlockByNumber", [hex(block), False])["timestamp"], 16)))
        logs = rpc(url, "eth_getLogs", [{"address": POOL, "topics": [SWAP_TOPIC], "fromBlock": hex(block), "toBlock": hex(to)}])
        for log in logs:
            data = log["data"][2:]
            words = [data[i : i + 64] for i in range(0, len(data), 64)]
            usdc, weth = signed(words[0]), signed(words[1])
            rows.append(
                (int(log["blockNumber"], 16), int(log["logIndex"], 16), usdc, weth, int(words[3], 16), int(words[2], 16))
            )
        block = to + 1
    rows.sort()
    with open(out, "w") as f:
        f.write("block,logIndex,amountUsdc,amountWeth,liquidity,sqrtPriceX96\n")
        for r in rows:
            f.write(",".join(str(x) for x in r) + "\n")
    last = int(rpc(url, "eth_getBlockByNumber", [hex(end), False])["timestamp"], 16)
    if stamps[-1][0] != end:
        stamps.append((end, last))
    with open(out + ".blocks.csv", "w") as f:
        f.write("block,timestamp\n")
        for b, t in stamps:
            f.write(f"{b},{t}\n")
    print(f"{len(rows)} swaps in blocks {start}..{end}")


if __name__ == "__main__":
    main()
