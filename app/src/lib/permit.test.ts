import assert from "node:assert/strict";
import test from "node:test";
import { concatHex, encodeAbiParameters, hashTypedData, keccak256, recoverAddress, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PERMIT_VALID_SECONDS, permitTypedData, toPermitArg } from "./permit.ts";

const token = "0x31d0220469e10c4E71834a79b1f276d740d3768F";
const spender = "0x3Ab71305d7277644D78a6051ACE255Cc9dDe59d7";
const account = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");

const typed = (version: string | null = "2") =>
  permitTypedData({ token, name: "USDC", version, chainId: 1301, owner: account.address, spender, value: 20_000_000n, nonce: 4n, nowSeconds: 1_000.9 });

test("the typed data hashes to the digest EIP-2612 tokens verify", () => {
  const t = typed();
  const viemDigest = hashTypedData(t);
  const structHash = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
      [keccak256(stringToHex("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)")), account.address, spender, 20_000_000n, 4n, t.message.deadline],
    ),
  );
  const domain = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [keccak256(stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")), keccak256(stringToHex("USDC")), keccak256(stringToHex("2")), 1301n, token],
    ),
  );
  assert.equal(viemDigest, keccak256(concatHex(["0x1901", domain, structHash])));
});

test("the deadline is half an hour out, counted in whole seconds", () => {
  assert.equal(PERMIT_VALID_SECONDS, 1800);
  assert.equal(typed().message.deadline, 1_000n + 1800n);
});

test("a token without a version uses 1", () => {
  assert.equal(typed(null).domain.version, "1");
  assert.equal(typed("2").domain.version, "2");
});

test("the zapper's permit struct recovers the signer from the same digest", async () => {
  const t = typed();
  const signature = await account.signTypedData(t);
  const p = toPermitArg(t, signature);
  assert.ok(p.v === 27 || p.v === 28);
  assert.equal(p.value, 20_000_000n);
  assert.equal(p.deadline, t.message.deadline);
  const back = await recoverAddress({ hash: hashTypedData(t), signature: { r: p.r, s: p.s, v: BigInt(p.v) } });
  assert.equal(back, account.address);
});

test("a wallet that returns v as 0 or 1 still yields 27 or 28", () => {
  const t = typed();
  const r = `0x${"11".repeat(32)}` as const;
  const s = `0x${"22".repeat(32)}` as const;
  assert.equal(toPermitArg(t, `${r}${s.slice(2)}00`).v, 27);
  assert.equal(toPermitArg(t, `${r}${s.slice(2)}01`).v, 28);
  assert.equal(toPermitArg(t, `${r}${s.slice(2)}1b`).v, 27);
});
