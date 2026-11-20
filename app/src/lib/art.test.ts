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

test("rank gear is drawn only for a rank, in blue, and never changes the face underneath", () => {
  const a = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
  const bare = [...portraitBuf(a).d];
  for (const hw of ["bandana", "goggles", "helmet"] as const) {
    const worn = [...portraitBuf(a, hw).d];
    assert.notDeepEqual(worn, bare);
    // every changed pixel is one of the blues (6 to 9), so rank is the only blue on a face
    worn.forEach((c, i) => { if (c !== bare[i]) assert.ok(c >= 6 && c <= 9, `${hw} pixel ${i} is ${c}`); });
  }
  // no bare face has any blue, across many addresses (hair, eyes and marks vary per address)
  for (let i = 0; i < 300; i++) {
    const addr = "0x" + (i * 2654435761).toString(16).padStart(40, "0");
    assert.ok([...portraitBuf(addr).d].every((c) => c < 6 || c === 255), addr);
  }
});
