import type { Address, Hex } from "viem";

export type ConfigData = {
  halfWidth: number;
  trigger: number;
  cooldown: number;
  maxRebalancesPerDay: number;
  floorShareE6: number;
  keeperShareE6: number;
  royaltyE6: number;
};

export type StrategyData = {
  id: number;
  smith: Address;
  parent: bigint;
  forgedAt: bigint;
  retired: boolean;
  isCopy: boolean;
  hallmark: Hex;
  config: ConfigData;
  baseLower: number;
  baseUpper: number;
  limitLower: number;
  limitUpper: number;
  floorLiquidity: bigint;
  baseLiquidity: bigint;
  limitLiquidity: bigint;
  lastRebalance: bigint;
  idle0: bigint;
  idle1: bigint;
  budget0: bigint;
  budget1: bigint;
  totalShares: bigint;
};

export type AccountData = {
  shares: bigint;
  basis0: bigint;
  basis1: bigint;
  realised: bigint;
  charged: bigint;
  carry: bigint;
  lastDepositBlock: bigint;
};
