import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultDevice, HIDDEN_MUSEUMS, isOrientation, MUSEUMS, ORIENTATIONS, VISIBLE_MUSEUMS } from "../src/lib/devices.ts";

test("landscape originals default to desktop", () => {
  assert.equal(defaultDevice({ width: 4000, height: 2500 }), "desktop");
});
test("portrait originals default to mobile", () => {
  assert.equal(defaultDevice({ width: 2000, height: 4000 }), "mobile");
});
test("square, unknown or too-small originals fall back to original", () => {
  assert.equal(defaultDevice({ width: 3000, height: 3000 }), "original");
  assert.equal(defaultDevice({ width: null, height: null }), "original");
  assert.equal(defaultDevice({ width: 300, height: 200 }), "original");
});
test("orientation ranges match their screen shapes", () => {
  const r = (t: string) => ORIENTATIONS.find((o) => o.type === t)!;
  assert.ok(16 / 9 >= r("landscape").min && 16 / 9 <= r("landscape").max);
  assert.ok(1290 / 2796 >= r("portrait").min && 1290 / 2796 <= r("portrait").max);
  assert.ok(isOrientation("portrait") && !isOrientation("square"));
});
test("museums whose image servers don't answer are left out of the filter, footer and About page", () => {
  const visible = VISIBLE_MUSEUMS.map(([k]) => k);
  assert.ok(!visible.includes("smk") && !visible.includes("aic"));
  // A typo here would silently hide nothing, and the rest must stay on the site.
  assert.ok(HIDDEN_MUSEUMS.every((m) => m in MUSEUMS));
  assert.deepEqual(visible, ["met", "cleveland", "nga", "rijks", "smithsonian", "europeana"]);
});
