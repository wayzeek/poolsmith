import type { Address } from "viem";

/**
 * How long a signed deposit or withdraw authorisation stays valid: ten minutes, which covers reading the wallet's prompt and the
 * confirmation that follows, and leaves a stray signature little time to be of use. The vault also refuses it once
 * its single-use nonce is spent.
 */
export const AUTH_VALID_SECONDS = 600;

/** The vault's EIP-712 domain (name and version are fixed in PoolsmithVault._domainNameAndVersion). */
export const authDomain = (chainId: number, vault: Address) => ({ name: "Poolsmith", version: "1", chainId, verifyingContract: vault }) as const;

/** Field order and types of PoolsmithVault's DEPOSIT_TYPEHASH. */
export const DEPOSIT_AUTH_TYPES = {
  DepositAuthorization: [
    { name: "strategyId", type: "uint256" },
    { name: "zapper", type: "address" },
    { name: "inputToken", type: "address" },
    { name: "maxSpend", type: "uint256" },
    { name: "minAmount0", type: "uint256" },
    { name: "minAmount1", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export type DepositAuth = {
  strategyId: bigint;
  zapper: Address;
  inputToken: Address;
  maxSpend: bigint;
  minAmount0: bigint;
  minAmount1: bigint;
  nonce: bigint;
  deadline: bigint;
};

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

/**
 * The authorisation for a single-token deposit. `maxSpend` is the typed amount, the most the zapper may take; the minimums
 * are what the vault must accept into the strategy, so a worse price reverts the whole transaction.
 */
export function depositAuth(p: {
  strategyId: number;
  zapper: Address;
  /** USDC's address, or null to pay in ETH. */
  usdc: Address | null;
  amountIn: bigint;
  minEth: bigint;
  minUsdc: bigint;
  nonce: bigint;
  nowSeconds: number;
}): DepositAuth {
  return {
    strategyId: BigInt(p.strategyId),
    zapper: p.zapper,
    inputToken: p.usdc ?? ZERO_ADDRESS,
    maxSpend: p.amountIn,
    minAmount0: p.minEth,
    minAmount1: p.minUsdc,
    nonce: p.nonce,
    deadline: BigInt(Math.floor(p.nowSeconds) + AUTH_VALID_SECONDS),
  };
}

/** Field order and types of AuthLib.WITHDRAW_TYPEHASH. */
export const WITHDRAW_AUTH_TYPES = {
  WithdrawAuthorization: [
    { name: "strategyId", type: "uint256" },
    { name: "shares", type: "uint256" },
    { name: "outputToken", type: "address" },
    { name: "minOut", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "zapper", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export type WithdrawAuth = {
  strategyId: bigint;
  shares: bigint;
  outputToken: Address;
  minOut: bigint;
  recipient: Address;
  zapper: Address;
  nonce: bigint;
  deadline: bigint;
};

/**
 * The authorisation for a withdrawal paid out in one token. `minOut` is the least the recipient's balance of that token
 * must rise by, so a worse price reverts the whole transaction.
 */
export function withdrawAuth(p: {
  strategyId: number;
  shares: bigint;
  /** USDC's address, or null to receive ETH. */
  usdc: Address | null;
  minOut: bigint;
  recipient: Address;
  zapper: Address;
  nonce: bigint;
  nowSeconds: number;
}): WithdrawAuth {
  return {
    strategyId: BigInt(p.strategyId),
    shares: p.shares,
    outputToken: p.usdc ?? ZERO_ADDRESS,
    minOut: p.minOut,
    recipient: p.recipient,
    zapper: p.zapper,
    nonce: p.nonce,
    deadline: BigInt(Math.floor(p.nowSeconds) + AUTH_VALID_SECONDS),
  };
}

/** A random single-use nonce: 256 bits from the browser's random source, so two signatures never share one. */
export function newNonce(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
}
