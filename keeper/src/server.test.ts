import assert from "node:assert/strict";
import { connect } from "node:net";
import test from "node:test";
import type { AddressInfo } from "node:net";
import { serve } from "./server.ts";
import type { Config } from "./config.ts";

/** Sends a raw request line, so paths Node accepts but `new URL` refuses reach the handler unchanged. */
function raw(port: number, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect(port, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let out = "";
    s.on("data", (d) => (out += d));
    s.on("end", () => resolve(out));
    s.on("error", reject);
  });
}

test("odd request paths answer 400 and the server keeps serving", async () => {
  const config = { chain: { id: 1301 }, vault: "0xvault", startBlock: 1n, port: 0, poolManager: "0xpm" } as unknown as Config;
  const indexer = { logs: [], scannedTo: 10n } as never;
  const snapshots = { rows: [] } as never;
  const swaps = { swaps: [], anchors: [[1, 1000]], scannedTo: 10n, resolved: 0 } as never;
  const server = serve(config, indexer, snapshots, swaps);
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  try {
    for (const path of ["//", "//x:y@", "/\\\\\\\\", "//[::1"]) {
      const res = await raw(port, path);
      assert.match(res, /^HTTP\/1\.1 (400|404)/, `${path} answered: ${res.split("\r\n")[0]}`);
    }
    const ok = await raw(port, "/status");
    assert.match(ok, /^HTTP\/1\.1 200/);
    const act = await raw(port, "/activity?type=nope");
    assert.match(act, /^HTTP\/1\.1 400/);
    const page = await raw(port, "/activity");
    assert.match(page, /^HTTP\/1\.1 200/);
  } finally {
    server.close();
  }
});
