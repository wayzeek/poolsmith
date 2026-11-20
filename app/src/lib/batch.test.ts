import assert from "node:assert/strict";
import test from "node:test";
import { capabilitiesFor, supportsAtomic } from "./batch.ts";

test("atomic batching is recognised in the current and the earlier capability shapes only", () => {
  assert.equal(supportsAtomic({ atomic: { status: "supported" } }), true);
  assert.equal(supportsAtomic({ atomic: { status: "ready" } }), true);
  assert.equal(supportsAtomic({ atomic: { status: "unsupported" } }), false);
  assert.equal(supportsAtomic({ atomicBatch: { supported: true } }), true);
  assert.equal(supportsAtomic(undefined), false);
  assert.equal(supportsAtomic({}), false);
});

test("capabilities are picked by hex or decimal chain id", () => {
  assert.deepEqual(capabilitiesFor({ "0x7a69": { atomic: { status: "supported" } } }, 31337), { atomic: { status: "supported" } });
  assert.deepEqual(capabilitiesFor({ "1301": { a: 1 } }, 1301), { a: 1 });
  assert.equal(capabilitiesFor({ "0x1": {} }, 5), undefined);
});
