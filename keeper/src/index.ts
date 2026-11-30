// The Poolsmith local service: one process that indexes the vault's logs and the pool's swaps into JSON files, takes an hourly snapshot
// of every strategy (snapshots.ts), serves both over HTTP on localhost, and (unless --no-keeper) runs the keeper
// that pokes strategies when their rules allow.
//
// Flags: --no-keeper  index, snapshot and serve only, no key needed
//        --dry-run    run the keeper's checks but send nothing; needs KEEPER_ADDRESS, no key or password
//        --align      also trade the pool back to the band's edge when it drifts outside the vault's band (see
//                     aligner.ts); needs ALIGN_MAX_ETH and ALIGN_MAX_USDC, and cannot run with --no-keeper
//        --trade      also replay real mainnet swaps into the pool at real speed (see trader.ts), from the trader's
//                     own account; needs TRADE_MAX_ETH and TRADE_MAX_USDC, and TRADER_ADDRESS with --dry-run
// Env:   RPC_URL (default the public Unichain Sepolia RPC), VAULT and START_BLOCK (default from deployments/ and
//        broadcast/), PORT (8787), POLL_MS (4000), KEYSTORE (a Foundry keystore name or path; the password is
//        prompted), PRIVATE_KEY (alternative to KEYSTORE), KEEPER_ADDRESS (for --dry-run), ALWAYS_POKE (see keeper.ts),
//        TRADER_KEYSTORE and TRADER_PRIVATE_KEY (the trader's account, as KEYSTORE and PRIVATE_KEY), TRADER_ADDRESS.
import { createPublicClient, http, type Account, type Address } from "viem";
import { readAlignSettings, startAligner } from "./aligner.ts";
import { loadConfig, log } from "./config.ts";
import { Indexer } from "./indexer.ts";
import { startKeeper } from "./keeper.ts";
import { serve } from "./server.ts";
import { loadSigner, loadTraderSigner } from "./signer.ts";
import { Snapshots } from "./snapshots.ts";
import { SwapIndexer } from "./swaps.ts";
import { readTradeSettings, startTrader } from "./trader.ts";

const args = new Set(process.argv.slice(2));
const noKeeper = args.has("--no-keeper");
const dryRun = args.has("--dry-run");
const align = args.has("--align");
const trade = args.has("--trade");
if (align && noKeeper) throw new Error("--align needs the keeper account: drop --no-keeper");
// Read before the password prompt so a missing cap fails at once.
const alignSettings = align ? readAlignSettings() : undefined;
const tradeSettings = trade ? readTradeSettings() : undefined;

const config = await loadConfig();
const client = createPublicClient({ chain: config.chain, transport: http(config.rpc) });

// Ask for the password first, before any output scrolls past it.
let account: Account | undefined;
if (!noKeeper) {
  // A dry run only simulates, so it needs just an address, not a key.
  if (dryRun) {
    const address = process.env.KEEPER_ADDRESS as Address | undefined;
    if (!address) throw new Error("--dry-run needs KEEPER_ADDRESS, the address to simulate pokes from (no key needed)");
    account = { address, type: "json-rpc" };
  } else account = await loadSigner();
}
let trader: Account | undefined;
if (trade) {
  if (dryRun) {
    const address = process.env.TRADER_ADDRESS as Address | undefined;
    if (!address) throw new Error("--dry-run --trade needs TRADER_ADDRESS, the address to simulate trades from (no key needed)");
    trader = { address, type: "json-rpc" };
  } else trader = await loadTraderSigner();
  // Separate accounts keep the trader's nonces from colliding with the keeper's pokes and alignments.
  if (account && trader.address.toLowerCase() === account.address.toLowerCase())
    throw new Error("the trader must send from its own account, not the keeper's: use a different TRADER_KEYSTORE");
}

const indexer = new Indexer(config, client);
const snapshots = new Snapshots(config, client);
const swaps = new SwapIndexer(config, client);
serve(config, indexer, snapshots, swaps);
indexer.start();
swaps.start();
snapshots.start();
// With --align and --trade together, the trader asks the aligner for a check as soon as each trade lands.
let alignNow: ((block: bigint) => void) | undefined;
if (account) {
  if (alignSettings) alignNow = startAligner(config, client, account, dryRun, alignSettings).alignNow;
  startKeeper(config, client, account, dryRun);
}
else log("keeper off (--no-keeper): indexing, snapshotting and serving only");
if (trader && tradeSettings) startTrader(config, client, { account: trader, dryRun, caps: tradeSettings, afterTrade: alignNow });
