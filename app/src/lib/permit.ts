import { parseSignature, type Address, type Hex } from "viem";

/**
 * How long a signed USDC permit stays valid: half an hour. The permit is for the exact amount and one spender, so a
 * stray one can do little, but it should not outlive the click that asked for it by much. The zapper ignores a permit
 * that has lapsed, and the transfer then fails if no allowance exists.
 */
export const PERMIT_VALID_SECONDS = 1800;

/** EIP-2612's field order and types. */
export const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/** The token reads a permit needs. `version` is missing on some tokens, which then use "1". */
export const permitReadAbi = [
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "version", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "nonces", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

export type PermitTypedData = ReturnType<typeof permitTypedData>;

/**
 * What the wallet signs to let `spender` pull exactly `value` of the token from `owner`. The domain comes from the
 * token itself (its name, its version and the chain), because a permit signed against the wrong domain is rejected.
 */
export function permitTypedData(p: {
  token: Address;
  /** The token's name() as it hashes into its EIP-712 domain. */
  name: string;
  /** The token's version(), or null when it has none, which means "1". */
  version: string | null;
  chainId: number;
  owner: Address;
  spender: Address;
  value: bigint;
  nonce: bigint;
  nowSeconds: number;
}) {
  return {
    domain: { name: p.name, version: p.version ?? "1", chainId: p.chainId, verifyingContract: p.token },
    types: PERMIT_TYPES,
    primaryType: "Permit" as const,
    message: {
      owner: p.owner,
      spender: p.spender,
      value: p.value,
      nonce: p.nonce,
      deadline: BigInt(Math.floor(p.nowSeconds) + PERMIT_VALID_SECONDS),
    },
  };
}

/** The zapper's Permit struct from a wallet's 65-byte signature over the typed data above. */
export function toPermitArg(typed: PermitTypedData, signature: Hex) {
  const sig = parseSignature(signature);
  // Wallets return v as 27/28 or as 0/1; the token's ecrecover needs 27/28.
  const v = sig.v !== undefined ? Number(sig.v) : 27 + sig.yParity;
  return { value: typed.message.value, deadline: typed.message.deadline, v: v < 27 ? v + 27 : v, r: sig.r, s: sig.s };
}
