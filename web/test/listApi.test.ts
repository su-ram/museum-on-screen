import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, dbError, errorResponse } from "../src/lib/apiError.ts";
import { listParams } from "../src/lib/listParams.ts";

const ID = "40000000-0000-4000-8000-000000000000";
const parse = (qs: string) => listParams(new URLSearchParams(qs));
const answer = async (e: unknown) => { const r = errorResponse(e); return [r.status, await r.json()] as const; };

test("reads the list parameters; empty ones count as not given", () => {
  assert.deepEqual(parse(`q= monet &museum=met&orientation=portrait&page=3&shuffle=7&after=${ID}&before=`), {
    q: "monet", museum: "met", orientation: "portrait", page: 3, shuffle: 7, after: ID, before: undefined,
  });
  assert.equal(parse("").page, undefined);
});
test("wrong values are refused with the name of the parameter", () => {
  for (const qs of ["museum=louvre", "orientation=square", `page=0&after=${ID}`, `page=abc&after=${ID}`, "shuffle=-1", "after=5", "before=x", "page=2"]) {
    const name = qs.split("=")[0]!;
    assert.throws(() => parse(qs), (e: unknown) => e instanceof ApiError && e.code === "bad_request" && e.message.startsWith(name), qs);
  }
});
test("timeout, wrong request, missing artwork and other failures have their own codes", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const codes = [];
  for (const e of [dbError({ code: "57014", message: "canceling statement" }), new ApiError("bad_request", "x"), new ApiError("not_found", "x"), new TypeError("fetch failed")]) {
    const [status, body] = await answer(e);
    assert.deepEqual(Object.keys(body), ["error", "code"]);
    codes.push([status, body.code]);
  }
  assert.deepEqual(codes, [[504, "timeout"], [400, "bad_request"], [404, "not_found"], [503, "unavailable"]]);
  assert.equal(log.mock.callCount(), 2); // only our own failures are logged
});
test("database text is not shown to the caller", async (t) => {
  t.mock.method(console, "error", () => {});
  const [, body] = await answer(dbError({ code: "42703", message: 'column "secret" does not exist' }));
  assert.ok(!body.error.includes("secret"));
});
