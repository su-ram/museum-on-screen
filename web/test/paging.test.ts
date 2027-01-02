import { test } from "node:test";
import assert from "node:assert/strict";
import { fixTotal, planAfter, planBefore, seedStart, ttlCache, isUuid, seedFromTime, parseSeed, withShuffle, withoutShuffle } from "../src/lib/paging.ts";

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

test("seedFromTime differs per millisecond and stays in range", () => {
  const t = 1_800_000_000_000;
  assert.notEqual(seedFromTime(t), seedFromTime(t + 1));
  for (const n of [0, 1, 2147483646, 2147483647, 2147483648, t, Number.MAX_SAFE_INTEGER, NaN]) {
    const s = seedFromTime(n);
    assert.ok(Number.isInteger(s) && s >= 1 && s <= 2147483647, String(n));
  }
});
test("parseSeed accepts only 1..2147483647", () => {
  assert.equal(parseSeed("42"), 42);
  assert.equal(parseSeed("2147483647"), 2147483647);
  for (const bad of [undefined, "", "0", "-1", "2147483648", "1.5", "abc", "99999999999"]) assert.equal(parseSeed(bad), undefined);
});

// Fake ids, read by following planAfter / planBefore the way listArtworks does.
const ids = Array.from({ length: 450 }, (_, i) => `${(i * 0x9e3779b1 % 0xffffffff).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`).sort();
const run = (steps: ReturnType<typeof planAfter>, size: number) => {
  let rows: string[] = [];
  for (const s of steps) {
    const need = size - rows.length;
    if (need <= 0) break;
    let m = ids.filter((id) => (!s.gt || id > s.gt) && (!s.gte || id >= s.gte) && (!s.lt || id < s.lt));
    if (!s.asc) m = m.reverse();
    rows = rows.concat(m.slice(0, need));
  }
  return rows;
};
test("paging from any start visits every id once, and back returns the same pages", () => {
  const size = 100;
  const starts = [null, "00000000-0000-4000-8000-000000000000", "ffffffff-ffff-4fff-8fff-ffffffffffff", ids[150], ids[449], ids[1], ...[1, 2, 3, 4, 5].map((s) => seedStart(() => ((s * 7919) % 97) / 97 + 0.001 * s))];
  for (const start of starts) {
    const pages: string[][] = [];
    let after: string | null = null;
    for (;;) {
      const rows = run(planAfter(start, after), size + 1);
      const page = rows.slice(0, size);
      pages.push(page);
      if (rows.length <= size) break;
      after = page.at(-1)!;
    }
    const all = pages.flat();
    assert.equal(all.length, ids.length);
    assert.deepEqual([...all].sort(), ids);
    for (let i = pages.length - 1; i > 0; i--) {
      const back = run(planBefore(start, pages[i][0]), size).reverse();
      assert.deepEqual(back, pages[i - 1]);
    }
  }
});

test("withShuffle / withoutShuffle keep other conditions and #gallery", () => {
  const u = "/?q=monet&museum=met&orientation=landscape#gallery";
  assert.equal(withShuffle(u, 7), "/?q=monet&museum=met&orientation=landscape&shuffle=7#gallery");
  assert.equal(withShuffle("/?shuffle=3&q=a#gallery", 9), "/?shuffle=9&q=a#gallery");
  assert.equal(withoutShuffle("/?q=monet&shuffle=7#gallery"), "/?q=monet#gallery");
  assert.equal(withoutShuffle("/?shuffle=7#gallery"), "/#gallery");
  assert.equal(withoutShuffle("/?shuffle=7"), "/");
  assert.equal(withoutShuffle(withShuffle("/", 5)), "/");
});
