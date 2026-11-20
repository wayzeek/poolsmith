import assert from "node:assert/strict";
import test from "node:test";
import { WaitForCallsStatusTimeoutError } from "viem";
import { isRejection, isTimeout } from "./tx.ts";

test("a slow chain is a timeout, not a failure, and a declined request is a rejection", () => {
  assert.equal(isTimeout(new WaitForCallsStatusTimeoutError({ id: "0x1" } as never)), true);
  assert.equal(isTimeout(new Error("The request timed out.")), true);
  assert.equal(isTimeout(new Error("execution reverted")), false);
  assert.equal(isRejection(Object.assign(new Error("x"), { code: 4001 })), true);
  assert.equal(isRejection(new Error("execution reverted")), false);
});
