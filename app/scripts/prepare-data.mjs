// Copies replay results and settings into public/replay and gathers whichever deployment files exist into
// src/generated/deployments.json, so the app builds before the Unichain Sepolia deployment file does.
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
  out[chainId] = dep;
}
const gen = join(app, "src", "generated");
mkdirSync(gen, { recursive: true });
writeFileSync(join(gen, "deployments.json"), JSON.stringify(out, null, 2));
console.log(`prepare-data: ${weeks.length} replay week(s), deployments for chains [${Object.keys(out).join(", ")}]`);
