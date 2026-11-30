// Serves the indexed logs on localhost. GET /logs[?fromBlock=N] returns every vault log from that block (default all);
// GET /status says how far the index has read; GET /snapshots returns the hourly strategy snapshots (snapshots.ts).
// GET /activity[?type=all|swaps|liquidity][&strategy=ID][&before=BLOCK:LOG][&limit=N] pages the pool's swaps and the
// vault's deposits, withdrawals, forges and band moves, newest first; GET /pool-stats gives the pool's 24-hour volume
// and fees from the indexed swaps (activity.ts). CORS is open because the app runs on another origin.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { log, type Config } from "./config.ts";
import type { Indexer } from "./indexer.ts";
import type { Snapshots } from "./snapshots.ts";
import type { SwapIndexer } from "./swaps.ts";
import { newestFirst, page, realMoves, stats24h, swapRow, timeAt, vaultRow, type ActivityRow, type Filter } from "./activity.ts";

export function serve(config: Config, indexer: Indexer, snapshots: Snapshots, swaps: SwapIndexer) {
  // The merged rows, newest first, rebuilt only when a log, a swap or a swap's account has been added or replaced, not
  // on every block the indexes read through.
  let cache: { key: string; rows: ActivityRow[] } | null = null;
  const rows = () => {
    const lastLog = indexer.logs[indexer.logs.length - 1];
    const lastSwap = swaps.swaps[swaps.swaps.length - 1];
    const key = [indexer.logs.length, lastLog?.blockNumber, lastLog?.logIndex, swaps.swaps.length, lastSwap?.blockNumber, lastSwap?.logIndex, swaps.resolved].join(":");
    if (cache?.key === key) return cache.rows;
    const at = (b: number) => timeAt(swaps.anchors, b);
    const vault = indexer.logs.map((l) => vaultRow(l, at(l.blockNumber))).filter((r): r is ActivityRow => r !== null);
    const merged = realMoves([...vault, ...swaps.swaps.map((s) => swapRow(s, at(s.blockNumber)))]).sort(newestFirst);
    cache = { key, rows: merged };
    return merged;
  };
  const server = createServer((req, res) => {
    // One bad request must never take the process down: it also runs the indexers, the keeper and the trader.
    try {
      handle(req, res);
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: e instanceof Error ? e.message : "internal error" });
      else res.destroy();
    }
  });
  // A request Node cannot even parse is closed with a 400 rather than left to raise.
  server.on("clientError", (_e, socket) => {
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    else socket.destroy();
  });
  function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      return json(res, 400, { error: "bad request path" });
    }
    const meta = { chainId: config.chain.id, vault: config.vault, startBlock: Number(config.startBlock), scannedTo: Number(indexer.scannedTo) };
    if (req.method === "GET" && url.pathname === "/status") return json(res, 200, { ...meta, logs: indexer.logs.length });
    if (req.method === "GET" && url.pathname === "/logs") {
      const from = Number(url.searchParams.get("fromBlock") ?? 0);
      if (!Number.isFinite(from)) return json(res, 400, { error: "bad fromBlock" });
      return json(res, 200, { ...meta, logs: indexer.logs.filter((l) => l.blockNumber >= from) });
    }
    if (req.method === "GET" && url.pathname === "/activity") {
      const type = url.searchParams.get("type") ?? "all";
      const sid = url.searchParams.get("strategy");
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25) || 25));
      const before = url.searchParams.get("before");
      if (before !== null && !/^\d+:\d+$/.test(before)) return json(res, 400, { error: "bad before: use BLOCK:LOGINDEX" });
      let filter: Filter;
      if (sid !== null || type === "strategy") {
        const id = Number(sid);
        if (!Number.isInteger(id) || id < 1) return json(res, 400, { error: "bad strategy id" });
        filter = { kind: "strategy", id };
      } else if (type === "all" || type === "swaps" || type === "liquidity") filter = { kind: type };
      else return json(res, 400, { error: "bad type: use all, swaps, liquidity or strategy" });
      if (!config.poolManager) return json(res, 404, { error: "pool activity is off: no PoolManager address (POOL_MANAGER or the deployment file)" });
      if (swaps.scannedTo < 0n) return json(res, 503, { error: "swaps are still being indexed" });
      return json(res, 200, { ...meta, swapsScannedTo: Number(swaps.scannedTo), ...page(rows(), filter, before, limit) });
    }
    if (req.method === "GET" && url.pathname === "/pool-stats") {
      if (!config.poolManager) return json(res, 404, { error: "pool activity is off: no PoolManager address (POOL_MANAGER or the deployment file)" });
      if (swaps.scannedTo < 0n) return json(res, 503, { error: "swaps are still being indexed" });
      const now = timeAt(swaps.anchors, Number(swaps.scannedTo));
      return json(res, 200, { chainId: config.chain.id, vault: config.vault, asOf: now, ...stats24h(swaps.swaps, (b) => timeAt(swaps.anchors, b), now) });
    }
    if (req.method === "GET" && url.pathname === "/snapshots")
      return json(res, 200, { chainId: config.chain.id, vault: config.vault, rows: snapshots.rows });
    json(res, 404, { error: "not found" });
  }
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
