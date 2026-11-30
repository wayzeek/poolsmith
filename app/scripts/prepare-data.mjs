// Copies replay results and settings into public/replay, gathers whichever deployment files exist into
// src/generated/deployments.json, so the app builds before the Unichain Sepolia deployment file does, and writes the
// span of the mainnet swap files the testnet trader replays into src/generated/replay-span.json.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..");
const root = join(app, "..");

const replayDir = join(app, "public", "replay");
rmSync(replayDir, { recursive: true, force: true });
mkdirSync(replayDir, { recursive: true });
// A replay is either one week ("2026-11-09") or a multi-week run ("run-2026-10-26"), each with its settings file.
const weeks = [];
const sim = join(root, "out-sim");
if (existsSync(sim)) {
  const found = readdirSync(sim).map((f) => [f, /^replay-((?:run-)?\d{4}-\d{2}-\d{2})\.json$/.exec(f)]).filter(([, m]) => m);
  // Single weeks are only used when no multi-week run exists.
  const useRuns = found.some(([, m]) => m[1].startsWith("run-"));
  for (const [f, m] of found) {
    if (useRuns && !m[1].startsWith("run-")) continue;
    cpSync(join(sim, f), join(replayDir, f));
    weeks.push(m[1]);
    const settings = join(root, "data", `replay-${m[1]}-settings.json`);
    if (existsSync(settings)) cpSync(settings, join(replayDir, `replay-${m[1]}-settings.json`));
  }
}
weeks.sort();
if (weeks.length === 0) console.warn("prepare-data: no replay found in out-sim; the app will show no replay results");
else if (!weeks.some((w) => w.startsWith("run-"))) console.warn("prepare-data: no multi-week run found; falling back to single-week results");
// The app shows the latest run when there is one, otherwise the latest single week.
const runs = weeks.filter((w) => w.startsWith("run-"));
writeFileSync(join(replayDir, "index.json"), JSON.stringify({ weeks, latest: runs.length ? runs[runs.length - 1] : weeks[weeks.length - 1] }, null, 2));

const files = { 31337: "local.json", 1301: "unichain-sepolia.json" };
const out = {};
for (const [chainId, name] of Object.entries(files)) {
  const p = join(root, "deployments", name);
  if (!existsSync(p)) continue;
  const dep = JSON.parse(readFileSync(p, "utf8"));
  // Log queries start at the vault's deployment block, read from Foundry's broadcast record when there is one, so
  // nodes that cap log ranges are not asked for the whole chain.
  const run = join(root, "broadcast", chainId === "31337" ? "LocalDemo.s.sol" : "Deploy.s.sol", chainId, "run-latest.json");
  if (dep.deployBlock === undefined && existsSync(run)) {
    try {
      const rec = JSON.parse(readFileSync(run, "utf8"));
      const tx = rec.transactions?.find((t) => t.contractAddress?.toLowerCase() === dep.vault.toLowerCase());
      const receipt = rec.receipts?.find((r) => r.transactionHash === tx?.hash);
      if (receipt?.blockNumber) dep.deployBlock = Number(BigInt(receipt.blockNumber));
    } catch {}
  }
  // Names for Poolsmith's own wallets (the keeper, the testnet trader) live in their own file, so a redeploy that
  // rewrites the deployment file cannot drop them.
  const labels = join(root, "deployments", `labels-${name}`);
  if (existsSync(labels)) {
    try {
      const w = JSON.parse(readFileSync(labels, "utf8")).wallets;
      if (w && typeof w === "object" && !Array.isArray(w)) {
        dep.wallets = Object.fromEntries(Object.entries(w).filter(([k, v]) => typeof k === "string" && typeof v === "string"));
      } else console.warn(`prepare-data: ${labels} has no wallets object; skipping labels`);
    } catch (e) {
      console.warn(`prepare-data: could not read ${labels}: ${e.message}; skipping labels`);
    }
  }
  out[chainId] = dep;
}
const gen = join(app, "src", "generated");
mkdirSync(gen, { recursive: true });
writeFileSync(join(gen, "deployments.json"), JSON.stringify(out, null, 2));

// The footer names the mainnet weeks the trader replays. Reading their first and last block timestamps here keeps the
// footer from loading the replay run, and null dates (no swap files) make it leave the sentence out.
const dataDir = join(root, "data");
const stamps = (existsSync(dataDir) ? readdirSync(dataDir) : [])
  .filter((f) => /^univ3-usdc-weth-500-.*\.csv\.blocks\.csv$/.test(f))
  .flatMap((f) => readFileSync(join(dataDir, f), "utf8").trim().split("\n").slice(1).map((line) => Number(line.split(",")[1])))
  .filter(Number.isFinite);
// The last block falls a few seconds before midnight UTC, so the end is rounded up to that midnight: the app and README
// name weeks Monday to Monday ("26 Oct to 2 Nov"), and the files cover whole days.
const DAY = 86_400;
const span = stamps.length ? { start: Math.min(...stamps), end: Math.ceil(Math.max(...stamps) / DAY) * DAY } : { start: null, end: null };
writeFileSync(join(gen, "replay-span.json"), JSON.stringify(span, null, 2));
if (!stamps.length) console.warn("prepare-data: no mainnet swap block files in data; the footer will not name the replayed weeks");
console.log(`prepare-data: ${weeks.length} replay week(s), deployments for chains [${Object.keys(out).join(", ")}], replayed span ${span.start} to ${span.end}`);
