// The pool's id and current sqrt price, read straight from the PoolManager's storage, shared by the aligner and the
// snapshots so both read the price the same way.
import { encodeAbiParameters, keccak256, parseAbi, type Address, type Hex, type PublicClient } from "viem";

export type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

const extsloadAbi = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

export function poolIdOf(key: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}

/** Slot 6 of the PoolManager holds the pools mapping; a pool's slot0 is at keccak(poolId . 6). */
export function poolSlot(key: PoolKey): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolIdOf(key), 6n]));
}

/** The pool's sqrt price (Q64.96), the low 160 bits of slot0, at `blockNumber` or the latest block. */
export async function readPoolSqrt(client: PublicClient, manager: Address, slot: Hex, blockNumber?: bigint): Promise<bigint> {
  const raw = await client.readContract({ address: manager, abi: extsloadAbi, functionName: "extsload", args: [slot], blockNumber });
  return BigInt(raw) & ((1n << 160n) - 1n);
}
