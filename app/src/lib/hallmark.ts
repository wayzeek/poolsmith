import { encodeAbiParameters, keccak256, type Hex } from "viem";
import type { Rules } from "./rules.ts";

/** keccak256(abi.encode(config)), matching IPoolsmithVault.hallmarkOf. */
export function hallmarkOf(r: Required<Rules>): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        {
          type: "tuple",
          components: [
            { name: "halfWidth", type: "int24" },
            { name: "trigger", type: "int24" },
            { name: "cooldown", type: "uint32" },
            { name: "maxRebalancesPerDay", type: "uint16" },
            { name: "floorShareE6", type: "uint24" },
            { name: "keeperShareE6", type: "uint24" },
            { name: "royaltyE6", type: "uint24" },
          ],
        },
      ],
      [r],
    ),
  );
}

export function configTuple(r: Required<Rules>) {
  return {
    halfWidth: r.halfWidth,
    trigger: r.trigger,
    cooldown: r.cooldown,
    maxRebalancesPerDay: r.maxRebalancesPerDay,
    floorShareE6: r.floorShareE6,
    keeperShareE6: r.keeperShareE6,
    royaltyE6: r.royaltyE6,
  };
}
