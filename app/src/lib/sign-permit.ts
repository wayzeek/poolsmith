import type { Config } from "wagmi";
import { readContract, signTypedData } from "wagmi/actions";
import type { Address } from "viem";
import { permitReadAbi, permitTypedData, toPermitArg } from "./permit.ts";

/**
 * Asks the wallet to sign a permit letting `spender` pull exactly `value` of `token`, and returns the zapper's Permit
 * struct. The token's name, version and nonce are read onchain, so this works on any EIP-2612 token, including a mock.
 */
export async function signPermit(
  config: Config,
  p: { token: Address; owner: Address; spender: Address; value: bigint; chainId: number },
) {
  const read = <N extends "name" | "version" | "nonces">(functionName: N, args?: readonly [Address]) =>
    readContract(config, { address: p.token, abi: permitReadAbi, functionName, args, chainId: p.chainId } as never) as Promise<N extends "nonces" ? bigint : string>;
  const [name, version, nonce] = await Promise.all([
    read("name"),
    // Some tokens have no version(); their domain then uses "1".
    read("version").catch(() => null),
    read("nonces", [p.owner]),
  ]);
  const typed = permitTypedData({ ...p, name, version, nonce, nowSeconds: Date.now() / 1000 });
  const signature = await signTypedData(config, { account: p.owner, ...typed });
  return toPermitArg(typed, signature);
}
