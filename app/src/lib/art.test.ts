import assert from "node:assert/strict";
import test from "node:test";
import { EMPTY } from "./art/buf.ts";
import { hallmarkMarks, pieceBuf, pieceRulesFor, portraitBuf } from "./art/pieces.ts";
import { hash53, seedBytes } from "./art/hash.ts";

const hm = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const cfg = { halfWidth: 264, floorShareE6: 100000 };

test("the same hallmark always gives the same piece, hallmark marks and bytes", () => {
  assert.deepEqual(hash53("x"), hash53("x"));
  assert.deepEqual(seedBytes("x"), seedBytes("x"));
  assert.deepEqual(hallmarkMarks(hm(1)), hallmarkMarks(hm(1)));
  assert.deepEqual([...pieceBuf(pieceRulesFor(hm(1), cfg)).d], [...pieceBuf(pieceRulesFor(hm(1), cfg)).d]);
});

test("different rules give different art, and a wider band makes a longer piece", () => {
  const marks = new Set(Array.from({ length: 40 }, (_, i) => JSON.stringify(hallmarkMarks(hm(i)))));
  assert.ok(marks.size > 30);
  const narrow = pieceBuf(pieceRulesFor(hm(7), { halfWidth: 100, floorShareE6: 100000 }));
  const wide = pieceBuf(pieceRulesFor(hm(7), { halfWidth: 1200, floorShareE6: 100000 }));
  assert.ok(wide.h > narrow.h);
  assert.notDeepEqual([...pieceBuf(pieceRulesFor(hm(1), cfg)).d], [...pieceBuf(pieceRulesFor(hm(2), cfg)).d]);
});

test("striking the four marks changes the blade, and a piece has pixels", () => {
  const r = pieceRulesFor(hm(3), cfg);
  assert.notDeepEqual([...pieceBuf(r, 0).d], [...pieceBuf(r, 4).d]);
  assert.ok(pieceBuf(r).d.some((c) => c !== EMPTY));
});

test("portraits come from the address, ignoring case", () => {
  const a = "0xAbC0000000000000000000000000000000000001";
  assert.deepEqual([...portraitBuf(a).d], [...portraitBuf(a.toLowerCase()).d]);
  assert.notDeepEqual([...portraitBuf(a).d], [...portraitBuf("0x0000000000000000000000000000000000000002").d]);
});
