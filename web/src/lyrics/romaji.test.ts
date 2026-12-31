// node --test web/src/lyrics/romaji.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { latinMora, romajiWords } from "./romaji.ts";

test("syllables", () => {
  assert.equal(latinMora("yoru"), 2);
  assert.equal(latinMora("shinbun"), 4);
  assert.equal(latinMora("kitte"), 3);
});

test("kana keep their own times, and pauses stay pauses", () => {
  const w = romajiWords([{ w: "きみ", s: 1000, e: 1400 }, { w: "の", s: 2000, e: 2300 }, { w: "こえ", s: 2300, e: 3000 }], "kimi no koe");
  assert.deepEqual(w.map((x) => [x.w.trim(), Math.round(x.s), Math.round(x.e)]), [["kimi", 1000, 1400], ["no", 2000, 2300], ["koe", 2300, 3000]]);
});

test("kanji take the syllables that are left", () => {
  const w = romajiWords([{ w: "夜", s: 0, e: 500 }, { w: "に", s: 500, e: 800 }, { w: "駆", s: 800, e: 1000 }, { w: "ける", s: 1000, e: 1600 }], "yoru ni kakeru");
  assert.equal(w[0].s, 0);
  assert.ok(w[1].s >= 500 && w[1].s < 800, String(w[1].s)); // while に is sung
  assert.equal(w[2].e, 1600);
  for (let i = 1; i < w.length; i++) assert.ok(w[i].s >= w[i - 1].e - 1);
});

test("nothing to light", () => {
  assert.deepEqual(romajiWords([], "a"), []);
  assert.deepEqual(romajiWords([{ w: "あ", s: 0, e: 1 }], ""), []);
});
