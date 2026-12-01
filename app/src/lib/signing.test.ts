import assert from "node:assert/strict";
import test from "node:test";
import { depositSteps, forgeSteps, payRoute, promptsNote, stepLine, swapSteps } from "./signing.ts";

test("USDC with enough allowance, or ETH, needs no approval at all", () => {
  assert.equal(payRoute({ isUsdc: true, allowanceEnough: true, canBatch: false }), "plain");
  assert.equal(payRoute({ isUsdc: false, allowanceEnough: false, canBatch: undefined }), "plain");
});

test("a missing allowance is batched where the wallet can, signed as a permit where it cannot, and unknown until asked", () => {
  assert.equal(payRoute({ isUsdc: true, allowanceEnough: false, canBatch: true }), "batch");
  assert.equal(payRoute({ isUsdc: true, allowanceEnough: false, canBatch: false }), "permit");
  assert.equal(payRoute({ isUsdc: true, allowanceEnough: false, canBatch: undefined }), undefined);
});

test("a permit deposit is three steps, two of them free signatures", () => {
  const steps = depositSteps("permit", "20 USDC");
  assert.deepEqual(
    steps.map((_, i) => stepLine(steps, i)),
    ["Step 1 of 3: sign to let Poolsmith spend 20 USDC (free)", "Step 2 of 3: sign the deposit (free)", "Step 3 of 3: confirm the deposit"],
  );
  assert.equal(promptsNote(steps), "Expect 3 wallet prompts: 2 free signatures and 1 confirmation.");
});

test("a batched or plain deposit is a signature and one confirmation", () => {
  const batch = depositSteps("batch", "20 USDC");
  assert.equal(stepLine(batch, 1), "Step 2 of 2: confirm the approval and deposit");
  assert.equal(promptsNote(batch), "Expect 2 wallet prompts: 1 free signature and 1 confirmation.");
  assert.equal(stepLine(depositSteps("plain", "1 ETH"), 1), "Step 2 of 2: confirm the deposit");
});

test("a forge from USDC on a wallet that cannot batch is permit, swap, approval, forge", () => {
  const steps = [...swapSteps("permit", "20 USDC"), ...forgeSteps(true, false)];
  assert.deepEqual(
    steps.map((_, i) => stepLine(steps, i)),
    ["Step 1 of 4: sign to let Poolsmith swap 20 USDC (free)", "Step 2 of 4: confirm the swap", "Step 3 of 4: confirm the USDC approval", "Step 4 of 4: confirm the forge"],
  );
  assert.equal(promptsNote(steps), "Expect 4 wallet prompts: 1 free signature and 3 confirmations.");
});

test("a forge on a batching wallet, or with the allowance already there, is shorter", () => {
  assert.equal(promptsNote([...swapSteps("batch", "20 USDC"), ...forgeSteps(true, true)]), "Expect 2 wallet prompts: 2 confirmations.");
  assert.equal(promptsNote([...swapSteps("plain", "20 USDC"), ...forgeSteps(false, false)]), "Expect 2 wallet prompts: 2 confirmations.");
  assert.equal(promptsNote(forgeSteps(false, false)), "Expect 1 wallet prompt: 1 confirmation.");
});
