// End-to-end check of single-token deposits against a fork (or any chain with the contracts deployed).
//
//   anvil --fork-url https://sepolia.unichain.org --port 8546 --chain-id 1301
//   (deploy script/DeployOutsidePool.s.sol to it, with DEPLOYMENT_FILE pointing at a copy of the deployment file)
//   PK=<a throwaway key funded on the fork with ETH and USDC> DEPLOYMENT_FILE=../deployments/forktest.json \
//     node --experimental-strip-types scripts/zap-fork-check.ts
//
// For each mode it reads the pools the way the app does (src/lib/chain-data.ts), builds the route with src/lib/zap.ts, signs
// the authorisation with src/lib/zap-auth.ts, sends the transaction, and checks the result: never more than the typed
// amount spent, shares minted to the signer, nothing left in the zapper. Use a fresh key, not anvil's first one: that address
// carries contract code on public testnets, and the vault then checks signatures with ERC-1271 instead of ecrecover.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, erc20Abi, formatEther, formatUnits, http, parseEther, parseUnits, type Address, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { vaultAbi, zapperAbi } from "@poolsmith/abi";
import { loadStrategy, loadOracle, loadZapPools } from "../src/lib/chain-data.ts";
import { DEPOSIT_AUTH_TYPES, authDomain, depositAuth, newNonce } from "../src/lib/zap-auth.ts";
import { isQuote, quoteZap } from "../src/lib/zap.ts";

const env = (k: string, d: string) => process.env[k] ?? d;
const rpc = env("RPC", "http://127.0.0.1:8546");
const dep = JSON.parse(readFileSync(env("DEPLOYMENT_FILE", "../deployments/unichain-sepolia.json"), "utf8"));
const strategyId = Number(env("STRATEGY", "1"));
const slipBps = Number(env("SLIP_BPS", "300"));
if (!process.env.PK) throw new Error("Set PK to a throwaway private key that holds ETH and USDC on the fork");
const account = privateKeyToAccount(process.env.PK as `0x${string}`);
const chainId = Number(dep.chainId);
const chain = { id: chainId, name: "fork", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } as const;
const client = createPublicClient({ chain, transport: http(rpc) }) as PublicClient;
const wallet = createWalletClient({ account, chain, transport: http(rpc) });
const d = { vault: dep.vault as Address, hook: dep.hook as Address, zapper: dep.zapper as Address, usdc: dep.usdc as Address, poolManager: dep.poolManager as Address };

const fail = (msg: string): never => {
  console.error("FAIL:", msg);
  process.exit(1);
};
const wait = async (hash: `0x${string}`) => {
  const r = await client.waitForTransactionReceipt({ hash });
  if (r.status !== "success") fail(`transaction ${hash} reverted`);
  return r;
};

async function run(mode: "usdc" | "eth", text: string) {
  const amountIn = mode === "usdc" ? parseUnits(text, 6) : parseEther(text);
  const s = await loadStrategy(client, d as never, strategyId);
  const oracle = await loadOracle(client, d as never);
  const pools = await loadZapPools(client, d as never);
  if (!oracle || !pools) return fail("could not read the oracle or the pools");
  const price = Number(oracle.priceX96) / 2 ** 96;
  console.log(`\n== ${mode.toUpperCase()} only, ${text} ${mode.toUpperCase()}, strategy ${strategyId}`);
  console.log(`oracle ${(price * 1e12).toFixed(2)} USD/ETH, Poolsmith pool at ${((pools.inPool.sqrt ** 2) * 1e12).toFixed(2)} (L ${pools.inPool.liquidity.toExponential(2)}), outside pool ${pools.outside ? ((pools.outside.sqrt ** 2) * 1e12).toFixed(2) + ` (L ${pools.outside.liquidity.toExponential(2)}, fee ${pools.outside.fee})` : "unreadable"}`);

  const result = quoteZap({ s, pools, price, priceX96: oracle.priceX96, mode, amountIn, slipBps });
  if (!isQuote(result)) return fail(`no route: ${result.failure}`);
  console.log(`route: in-pool ${result.route.inPoolAmount}, outside ${result.route.outsideAmount}; expect ${(result.eth / 1e18).toFixed(6)} ETH + ${(result.usdc / 1e6).toFixed(4)} USDC; min ${formatEther(result.minEth)} ETH + ${formatUnits(result.minUsdc, 6)} USDC; cost ${(result.cost * 100).toFixed(3)}%`);
  if (!result.withinProtection) return fail("the app would refuse this quote: cost above price protection");

  if (mode === "usdc") {
    const allowance = (await client.readContract({ address: d.usdc, abi: erc20Abi, functionName: "allowance", args: [account.address, d.zapper] })) as bigint;
    if (allowance < amountIn) await wait(await wallet.writeContract({ address: d.usdc, abi: erc20Abi, functionName: "approve", args: [d.zapper, amountIn] }));
  }
  const before = {
    eth: await client.getBalance({ address: account.address }),
    usdc: (await client.readContract({ address: d.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] })) as bigint,
    shares: (await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "getAccount", args: [BigInt(strategyId), account.address] })).shares,
  };

  const auth = depositAuth({ strategyId, zapper: d.zapper, usdc: mode === "usdc" ? d.usdc : null, amountIn, minEth: result.minEth, minUsdc: result.minUsdc, nonce: newNonce(), nowSeconds: Date.now() / 1000 });
  // The chain's clock may run ahead of the machine's on a fork, so the deadline follows the chain.
  const block = await client.getBlock();
  auth.deadline = block.timestamp + 600n;
  const signature = await account.signTypedData({ domain: authDomain(chainId, d.vault), types: DEPOSIT_AUTH_TYPES, primaryType: "DepositAuthorization", message: auth });
  const hash = await wallet.writeContract({
    address: d.zapper,
    abi: zapperAbi,
    functionName: "zapDeposit",
    args: [auth, signature, amountIn, result.route],
    value: mode === "eth" ? amountIn : 0n,
  });
  const receipt = await wait(hash);

  const after = {
    eth: await client.getBalance({ address: account.address }),
    usdc: (await client.readContract({ address: d.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] })) as bigint,
    shares: (await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "getAccount", args: [BigInt(strategyId), account.address] })).shares,
  };
  const gas = receipt.gasUsed * receipt.effectiveGasPrice;
  const spentEth = before.eth - after.eth - gas;
  const spentUsdc = before.usdc - after.usdc;
  console.log(`spent ${formatEther(spentEth)} ETH (gas ${formatEther(gas)} extra) and ${formatUnits(spentUsdc, 6)} USDC; shares +${after.shares - before.shares}`);

  // Paying in USDC may hand back a little ETH (a refund), never take any.
  if (mode === "usdc" && (spentUsdc > amountIn || spentEth > 0n)) fail("spent more than typed, or took ETH");
  // Paying in ETH may hand back a little USDC (a refund), never take any.
  if (mode === "eth" && (spentEth > amountIn || spentUsdc > 0n)) fail("spent more than typed, or took USDC");
  if (after.shares <= before.shares) fail("no shares minted");
  const held = {
    eth: await client.getBalance({ address: d.zapper }),
    usdc: (await client.readContract({ address: d.usdc, abi: erc20Abi, functionName: "balanceOf", args: [d.zapper] })) as bigint,
  };
  if (held.eth !== 0n || held.usdc !== 0n) fail("the zapper kept funds");
  const acc = await client.readContract({ address: d.vault, abi: vaultAbi, functionName: "getAccount", args: [BigInt(strategyId), account.address] });
  console.log(`position basis: ${formatEther(acc.basis0)} ETH + ${formatUnits(acc.basis1, 6)} USDC`);
  const spentValue = mode === "usdc" ? Number(spentUsdc) : Number(spentEth) * price;
  console.log(`value spent ${(spentValue / 1e6).toFixed(4)} USD; expected deposit ${(result.eth * price + result.usdc) / 1e6 > 0 ? ((result.eth * price + result.usdc) / 1e6).toFixed(4) : "0"} USD`);
  console.log("OK");
}

await run("usdc", env("AMOUNT_USDC", "3"));
await run("eth", env("AMOUNT_ETH", "0.002"));
