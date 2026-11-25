// The pool's id, current sqrt price and active liquidity, read straight from the PoolManager's storage, shared by the aligner and the
// snapshots so both read the price the same way.
import { encodeAbiParameters, keccak256, parseAbi, type Address, type Hex, type PublicClient } from "viem";

export type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

const extsloadAbi = parseAbi([
  "function extsload(bytes32 slot) view returns (bytes32)",
  "function extsload(bytes32 startSlot, uint256 nSlots) view returns (bytes32[])",
]);

const Q96 = 2n ** 96n;

/** Dollars per ETH to the cent, from a sqrt price (USDC raw per wei: x 1e12 is dollars per ETH). */
export function dollars(sqrtPriceX96: bigint): string {
  const priceX96 = (sqrtPriceX96 * sqrtPriceX96) / Q96;
  const cents = (priceX96 * 10n ** 14n) / Q96;
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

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

/**
 * The pool's sqrt price and the liquidity active at it, in one read: slot0 packs the price, and the active liquidity
 * is the low 128 bits of the fourth word of the pool's state (slot0, two fee growths, liquidity), as the app reads it.
 */
export async function readPoolState(client: PublicClient, manager: Address, slot: Hex): Promise<{ sqrtX96: bigint; liquidity: bigint }> {
  const words = await client.readContract({ address: manager, abi: extsloadAbi, functionName: "extsload", args: [slot, 4n] });
  return { sqrtX96: BigInt(words[0]) & ((1n << 160n) - 1n), liquidity: BigInt(words[3]) & ((1n << 128n) - 1n) };
}
