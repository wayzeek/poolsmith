// Copies replay results and settings into public/replay and gathers whichever deployment files exist into
// src/generated/deployments.json, so the app builds before the Unichain Sepolia deployment file does.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..");
const root = join(app, "..");

const replayDir = join(app, "public", "replay");
mkdirSync(replayDir, { recursive: true });
const weeks = [];
const sim = join(root, "out-sim");
if (existsSync(sim)) {
  for (const f of readdirSync(sim)) {
    const m = /^replay-(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
    if (!m) continue;
    cpSync(join(sim, f), join(replayDir, f));
    weeks.push(m[1]);
    const settings = join(root, "data", `replay-${m[1]}-settings.json`);
    if (existsSync(settings)) cpSync(settings, join(replayDir, `replay-${m[1]}-settings.json`));
  }
}
weeks.sort();
writeFileSync(join(replayDir, "index.json"), JSON.stringify({ weeks }, null, 2));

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
