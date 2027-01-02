import { test } from "node:test";
import assert from "node:assert/strict";
import { fixTotal, planAfter, planBefore, seedStart, ttlCache, isUuid, seedFromTime, parseSeed, withShuffle, withoutShuffle, MAX_SEED, type Step } from "../src/lib/paging.ts";

test("a full page with an exact count keeps the count", () => {
  assert.equal(fixTotal(250, 100, 100, true), 250);
});
test("an underestimated or missing count still allows the next page (#16)", () => {
  assert.equal(fixTotal(120, 100, 100, true), 201);
  assert.equal(fixTotal(null, 100, 100, true), 201);
});
test("the last page reveals the exact total, also when it is full", () => {
  assert.equal(fixTotal(9999, 200, 37, false), 237);
  assert.equal(fixTotal(9999, 200, 100, false), 300);
  assert.equal(fixTotal(0, 0, 0, false), 0);
});
const A = "40000000-0000-4000-8000-000000000000";
const C = "80000000-0000-4000-8000-000000000000";
test("plain order reads after / before the cursor", () => {
  assert.deepEqual(planAfter(null, null), [{ gt: undefined, asc: true }]);
  assert.deepEqual(planAfter(null, A), [{ gt: A, asc: true }]);
  assert.deepEqual(planBefore(null, A), [{ lt: A, asc: false }]);
});
test("shuffled order wraps around the start point", () => {
  assert.deepEqual(planAfter(C, null), [{ gte: C, asc: true }, { lt: C, asc: true }]);
  assert.deepEqual(planAfter(C, A), [{ gt: A, lt: C, asc: true }]);
  assert.deepEqual(planBefore(C, A), [{ lt: A, asc: false }, { gte: C, asc: false }]);
});
test("seedStart is deterministic and uuid-shaped", () => {
  const mk = () => { let n = 0; return () => ((n = (n * 7 + 3) % 16) + 0.5) / 16; };
  const a = seedStart(mk());
  assert.equal(seedStart(mk()), a);
  assert.ok(isUuid(a));
  assert.ok(!isUuid("x"));
});
test("ttl cache expires", () => {
  let t = 0;
  const c = ttlCache<number>(100, () => t);
  c.set("k", 1);
  assert.equal(c.get("k"), 1);
  t = 100;
  assert.equal(c.get("k"), undefined);
});

test("seedFromTime: 1ms apart differs, always an integer in 1..2147483647", () => {
  const t = 1767225600000;
  for (let i = 0; i < 5000; i++) assert.notEqual(seedFromTime(t + i), seedFromTime(t + i + 1));
  for (const ms of [0, 1, t, Date.now(), 2 ** 40 + 7, MAX_SEED - 1, MAX_SEED, MAX_SEED + 1, -5, NaN]) {
    const s = seedFromTime(ms);
    assert.ok(Number.isInteger(s) && s >= 1 && s <= 2147483647, String(ms));
  }
});
test("parseSeed accepts only 1..2147483647", () => {
  assert.equal(parseSeed("123"), 123);
  assert.equal(parseSeed("2147483647"), 2147483647);
  for (const v of [undefined, "", "0", "-3", "2147483648", "abc", "1.5", "12345678901"]) assert.equal(parseSeed(v), undefined);
});

// Fake ids walked through the same plans the gallery uses.
function fakeIds(n: number) {
  let x = 12345;
  const ids = new Set<string>();
  while (ids.size < n) ids.add(seedStart(() => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 4294967296)));
  return [...ids].sort();
}
function run(ids: string[], steps: Step[], size: number) {
  let rows: string[] = [];
  for (const s of steps) {
    const need = size + 1 - rows.length;
    if (need <= 0) break;
    let r = ids.filter((id) => (!s.gt || id > s.gt) && (!s.gte || id >= s.gte) && (!s.lt || id < s.lt));
    if (!s.asc) r = r.reverse();
    rows = rows.concat(r.slice(0, need));
  }
  const hasMore = rows.length > size;
  return { rows: rows.slice(0, size), hasMore };
}
test("walking a seeded list to the end shows every id exactly once, and back gives the same pages", () => {
  const ids = fakeIds(437);
  const size = 50;
  const starts: (string | null)[] = [
    ids[0], // very first
    "00000000-0000-4000-8000-000000000000", // before everything
    "ffffffff-ffff-4fff-8fff-ffffffffffff", // after everything
    ids[ids.length - 1], // very last
    ids[size * 3 + 10], // wraps in the middle of a page
    ids[size * 3], // wraps exactly on a page border
    null,
  ];
  for (let seed = 1; seed <= 20; seed++) {
    let x = seed;
    starts.push(seedStart(() => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296)));
  }
  for (const start of starts) {
    const pages: string[][] = [];
    let after: string | null = null;
    for (;;) {
      const { rows, hasMore } = run(ids, planAfter(start, after), size);
      pages.push(rows);
      if (!hasMore) break;
      after = rows.at(-1)!;
    }
    const seen = pages.flat();
    assert.equal(seen.length, ids.length, `start ${start}`);
    assert.deepEqual([...seen].sort(), ids);
    for (let i = pages.length - 1; i > 0; i--) {
      const back = run(ids, planBefore(start, pages[i][0]), size).rows.reverse();
      assert.deepEqual(back, pages[i - 1], `start ${start} page ${i}`);
    }
  }
});

test("withShuffle / withoutShuffle keep other conditions and #gallery", () => {
  assert.equal(withShuffle("/?q=cat&museum=met#gallery", 42), "/?q=cat&museum=met&shuffle=42#gallery");
  assert.equal(withShuffle("/?shuffle=1&orientation=portrait#gallery", 42), "/?shuffle=42&orientation=portrait#gallery");
  assert.equal(withShuffle("/", 7), "/?shuffle=7");
  assert.equal(withoutShuffle("/?q=cat&shuffle=42&museum=met#gallery"), "/?q=cat&museum=met#gallery");
  assert.equal(withoutShuffle("/?shuffle=42#gallery"), "/#gallery");
  assert.equal(withoutShuffle("/?shuffle=42"), "/");
  assert.equal(withoutShuffle("/#gallery"), "/#gallery");
});
