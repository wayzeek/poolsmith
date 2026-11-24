import assert from "node:assert/strict";
import test from "node:test";
import { concatHex, encodeAbiParameters, hashTypedData, keccak256, stringToHex } from "viem";
import { AUTH_VALID_SECONDS, DEPOSIT_AUTH_TYPES, WITHDRAW_AUTH_TYPES, authDomain, depositAuth, newNonce, withdrawAuth, ZERO_ADDRESS } from "./zap-auth.ts";

const vault = "0x17b4a11Fc70EF7B7632A02f3957C886F613691ac";
const zapper = "0x3Ab71305d7277644D78a6051ACE255Cc9dDe59d7";
const usdc = "0x31d0220469e10c4E71834a79b1f276d740d3768F";

// The type string PoolsmithVault hashes (_DEPOSIT_TYPEHASH).
const SOLIDITY_TYPE =
  "DepositAuthorization(uint256 strategyId,address zapper,address inputToken,uint256 maxSpend,uint256 minAmount0,uint256 minAmount1,uint256 nonce,uint256 deadline)";

test("the typed data hashes to the digest the vault verifies", () => {
  const auth = depositAuth({ strategyId: 3, zapper, usdc, amountIn: 100_000_000n, minEth: 1n, minUsdc: 2n, nonce: 77n, nowSeconds: 1_000 });
  const viemDigest = hashTypedData({ domain: authDomain(1301, vault), types: DEPOSIT_AUTH_TYPES, primaryType: "DepositAuthorization", message: auth });

  // The same digest built the way PoolsmithVault builds it: Solady's EIP712 domain, then the struct hash.
  const typeHash = keccak256(stringToHex(SOLIDITY_TYPE));
  const structHash = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
      [typeHash, auth.strategyId, auth.zapper, auth.inputToken, auth.maxSpend, auth.minAmount0, auth.minAmount1, auth.nonce, auth.deadline],
    ),
  );
  const domainTypeHash = keccak256(stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"));
  const domain = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [domainTypeHash, keccak256(stringToHex("Poolsmith")), keccak256(stringToHex("1")), 1301n, vault],
    ),
  );
  assert.equal(viemDigest, keccak256(concatHex(["0x1901", domain, structHash])));
});

test("paying in ETH names the zero address; the cap is the typed amount; the deadline is ten minutes out", () => {
  const eth = depositAuth({ strategyId: 1, zapper, usdc: null, amountIn: 5n, minEth: 0n, minUsdc: 0n, nonce: 1n, nowSeconds: 2_000.9 });
  assert.equal(eth.inputToken, ZERO_ADDRESS);
  assert.equal(eth.maxSpend, 5n);
  assert.equal(eth.deadline, BigInt(2_000 + AUTH_VALID_SECONDS));
  assert.equal(AUTH_VALID_SECONDS, 600);
});

test("nonces are 256-bit values that do not repeat", () => {
  const seen = new Set<bigint>();
  for (let i = 0; i < 50; i++) {
    const n = newNonce();
    assert.ok(n >= 0n && n < 2n ** 256n);
    seen.add(n);
  }
  assert.equal(seen.size, 50);
});

// The type string AuthLib hashes (WITHDRAW_TYPEHASH).
const WITHDRAW_TYPE =
  "WithdrawAuthorization(uint256 strategyId,uint256 shares,address outputToken,uint256 minOut,address recipient,address zapper,uint256 nonce,uint256 deadline)";
const recipient = "0x00000000000000000000000000000000000000aa";

test("the withdraw typed data hashes to the digest the vault verifies", () => {
  const auth = withdrawAuth({ strategyId: 2, shares: 500n, usdc, minOut: 9n, recipient, zapper, nonce: 5n, nowSeconds: 1_000 });
  const viemDigest = hashTypedData({ domain: authDomain(1301, vault), types: WITHDRAW_AUTH_TYPES, primaryType: "WithdrawAuthorization", message: auth });
  const structHash = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }],
      [keccak256(stringToHex(WITHDRAW_TYPE)), auth.strategyId, auth.shares, auth.outputToken, auth.minOut, auth.recipient, auth.zapper, auth.nonce, auth.deadline],
    ),
  );
  const domainTypeHash = keccak256(stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"));
  const domain = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [domainTypeHash, keccak256(stringToHex("Poolsmith")), keccak256(stringToHex("1")), 1301n, vault],
    ),
  );
  assert.equal(viemDigest, keccak256(concatHex(["0x1901", domain, structHash])));
});

test("receiving ETH names the zero address; the deadline is ten minutes out", () => {
  const auth = withdrawAuth({ strategyId: 1, shares: 1n, usdc: null, minOut: 0n, recipient, zapper, nonce: 1n, nowSeconds: 3_000.5 });
  assert.equal(auth.outputToken, ZERO_ADDRESS);
  assert.equal(auth.deadline, BigInt(3_000 + AUTH_VALID_SECONDS));
});
