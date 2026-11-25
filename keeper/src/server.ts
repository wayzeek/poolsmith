// Serves the indexed logs on localhost. GET /logs[?fromBlock=N] returns every vault log from that block (default all);
// GET /status says how far the index has read; GET /snapshots returns the hourly strategy snapshots (snapshots.ts). CORS is open because the app runs on another localhost port.
import { createServer, type ServerResponse } from "node:http";
import { log, type Config } from "./config.ts";
import type { Indexer } from "./indexer.ts";
import type { Snapshots } from "./snapshots.ts";

export function serve(config: Config, indexer: Indexer, snapshots: Snapshots) {
  const server = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    const url = new URL(req.url ?? "/", "http://localhost");
    const meta = { chainId: config.chain.id, vault: config.vault, startBlock: Number(config.startBlock), scannedTo: Number(indexer.scannedTo) };
    if (req.method === "GET" && url.pathname === "/status") return json(res, 200, { ...meta, logs: indexer.logs.length });
    if (req.method === "GET" && url.pathname === "/logs") {
      const from = Number(url.searchParams.get("fromBlock") ?? 0);
      if (!Number.isFinite(from)) return json(res, 400, { error: "bad fromBlock" });
      return json(res, 200, { ...meta, logs: indexer.logs.filter((l) => l.blockNumber >= from) });
    }
    if (req.method === "GET" && url.pathname === "/snapshots")
      return json(res, 200, { chainId: config.chain.id, vault: config.vault, rows: snapshots.rows });
    json(res, 404, { error: "not found" });
  });
  server.on("error", (e: NodeJS.ErrnoException) => {
    console.error(e.code === "EADDRINUSE" ? `port ${config.port} is in use; set PORT to another one` : e.message);
    process.exit(1);
  });
  // Loopback only: this is a local helper, not a public API.
  server.listen(config.port, "127.0.0.1", () => log(`serving logs on http://127.0.0.1:${config.port}`));
  return server;
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}
