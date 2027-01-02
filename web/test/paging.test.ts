import { test } from "node:test";
import assert from "node:assert/strict";
import { fixTotal, planAfter, planBefore, seedStart, ttlCache, isUuid, seedFromTime, parseSeed, withShuffle, withoutShuffle, type Step } from "../src/lib/paging.ts";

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

test("seedFromTime: 1 ms apart differs, always an integer in 1..2147483647", () => {
  const t = 1_767_000_000_000;
  for (let i = 0; i < 2000; i++) {
    const a = seedFromTime(t + i), b = seedFromTime(t + i + 1);
    assert.notEqual(a, b);
    for (const x of [a, b]) assert.ok(Number.isInteger(x) && x >= 1 && x <= 2147483647);
  }
  for (const x of [0, 2147483646, 2147483647, 2147483648, -5, NaN, Infinity]) {
    const s = seedFromTime(x);
    assert.ok(Number.isInteger(s) && s >= 1 && s <= 2147483647);
  }
});
test("parseSeed accepts only 1..2147483647", () => {
  assert.equal(parseSeed("123"), 123);
  assert.equal(parseSeed("2147483647"), 2147483647);
  for (const v of ["0", "2147483648", "-1", "1.5", "abc", "", undefined]) assert.equal(parseSeed(v), undefined);
});

// A fake table of ids, read the way listArtworks does (steps in order until the page is full).
const run = (ids: string[], steps: Step[], n: number) => {
  let rows: string[] = [];
  for (const s of steps) {
    const need = n - rows.length;
    if (need <= 0) break;
    let r = ids.filter((id) => (!s.gt || id > s.gt) && (!s.gte || id >= s.gte) && (!s.lt || id < s.lt));
    r = s.asc ? r : [...r].reverse();
    rows = rows.concat(r.slice(0, need));
  }
  return rows;
};
test("walking with planAfter shows every id exactly once; planBefore returns the same pages", () => {
  const ids = Array.from({ length: 437 }, (_, i) => `${(i * 9973 % 65536).toString(16).padStart(4, "0")}0000-0000-4000-8000-${String(i).padStart(12, "0")}`).sort();
  const N = 50;
  const starts = [null, ids[0], ids[ids.length - 1], ids[3], ids[ids.length - 4], ids[217], "00000000-0000-4000-8000-000000000000", "ffffffff-ffff-4fff-bfff-ffffffffffff"];
  for (const s0 of [1, 2, 3, 99, 2147483647]) { let x = s0; starts.push(seedStart(() => { x = (x * 16807) % 2147483647; return x / 2147483647; })); }
  for (const start of starts) {
    const pages: string[][] = [];
    let after: string | null = null;
    for (;;) {
      const got = run(ids, planAfter(start, after), N + 1);
      const page = got.slice(0, N);
      pages.push(page);
      if (got.length <= N) break;
      after = page[page.length - 1];
    }
    const all = pages.flat();
    assert.equal(all.length, ids.length);
    assert.deepEqual([...all].sort(), ids);
    // and back again
    for (let i = pages.length - 1; i > 0; i--) {
      const back = run(ids, planBefore(start, pages[i][0]), N).reverse();
      assert.deepEqual(back, pages[i - 1]);
    }
  }
});

test("withShuffle / withoutShuffle keep other conditions and #gallery", () => {
  const u = "/?q=monet&museum=met&orientation=landscape#gallery";
  assert.equal(withShuffle(u, 77), "/?q=monet&museum=met&orientation=landscape&shuffle=77#gallery");
  assert.equal(withShuffle("/?shuffle=5&museum=met#gallery", 77), "/?shuffle=77&museum=met#gallery");
  assert.equal(withoutShuffle("/?q=monet&shuffle=77&museum=met#gallery"), "/?q=monet&museum=met#gallery");
  assert.equal(withoutShuffle("/?shuffle=77#gallery"), "/#gallery");
  assert.equal(withoutShuffle("/"), "/");
  assert.equal(withoutShuffle(withShuffle(u, 9)), u);
});
