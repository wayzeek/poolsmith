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

test("rank gear is drawn only for a rank, in the accent ramp, and never changes the face underneath", () => {
  const a = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
  const bare = [...portraitBuf(a).d];
  for (const hw of ["bandana", "goggles", "helmet"] as const) {
    const worn = [...portraitBuf(a, hw).d];
    assert.notDeepEqual(worn, bare);
    // every changed pixel is one of the accent steps (6 to 9), so rank is the only accent on a face
    worn.forEach((c, i) => { if (c !== bare[i]) assert.ok(c >= 6 && c <= 9, `${hw} pixel ${i} is ${c}`); });
  }
  // no bare face uses the accent ramp, across many addresses (hair, eyes and marks vary per address)
  for (let i = 0; i < 300; i++) {
    const addr = "0x" + (i * 2654435761).toString(16).padStart(40, "0");
    assert.ok([...portraitBuf(addr).d].every((c) => c < 6 || c === 255), addr);
  }
});

test("every piece is one connected shape that fits its sprite", () => {
  for (let i = 0; i < 600; i++)
    for (const [w, f] of [[1, 0], [2.4, 10], [6.3, 25], [12, 40]]) {
      const seed = "0x" + ((i * 2654435761) >>> 0).toString(16).padStart(8, "0") + "abcdef";
      const b = pieceBuf({ seed, widthPct: w, floorPct: f }, 0);
      const painted = [...b.d.keys()].filter((k) => b.d[k] !== 255);
      const seen = new Set([painted[0]]);
      const stack = [painted[0]];
      while (stack.length) {
        const k = stack.pop()!;
        const x = k % b.w;
        const y = Math.floor(k / b.w);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const X = x + dx;
            const Y = y + dy;
            const q = Y * b.w + X;
            if (X >= 0 && Y >= 0 && X < b.w && Y < b.h && !seen.has(q) && b.d[q] !== 255) {
              seen.add(q);
              stack.push(q);
            }
          }
      }
      assert.equal(seen.size, painted.length, `${seed} at ±${w}% with ${f}% safety share`);
    }
});
