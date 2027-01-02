import { test } from "node:test";
import assert from "node:assert/strict";
import { fixTotal, planAfter, planBefore, seedStart, ttlCache, isUuid } from "../src/lib/paging.ts";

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
