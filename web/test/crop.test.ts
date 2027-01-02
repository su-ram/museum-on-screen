import { test } from "node:test";
import assert from "node:assert/strict";
import { bigEnough, cropPixels, drawBox, effectiveSize, initialBox, keyBox, minSize, moveBox, parseCropQuery, resizeBox, stageRatio, targetOf, type Box, type Handle, type Size, type Target } from "../src/lib/crop.ts";

const EPS = 1e-9;
function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function check(box: Box, src: Size, target: Target, label: string) {
  assert.ok(box.x >= -EPS && box.y >= -EPS, `${label}: origin ${JSON.stringify(box)}`);
  assert.ok(box.x + box.w <= 1 + EPS && box.y + box.h <= 1 + EPS, `${label}: inside ${JSON.stringify(box)}`);
  const min = minSize(src, target);
  assert.ok(box.w >= min.w - EPS && box.h >= min.h - EPS, `${label}: min ${JSON.stringify(box)}`);
  if (target) assert.ok(Math.abs((box.w * src.width) / (box.h * src.height) - target.width / target.height) < 1e-6, `${label}: ratio`);
}

const SOURCES: Size[] = [{ width: 4000, height: 3000 }, { width: 3000, height: 5000 }, { width: 2600, height: 1500 }, { width: 900, height: 700 }];

test("random drags keep the box inside, in shape and not below the minimum", () => {
  const rand = rng(7);
  const handles: Handle[] = ["nw", "ne", "sw", "se", "n", "e", "s", "w"];
  for (const src of SOURCES) {
    for (const device of [null, "desktop", "mobile", "laptop"] as const) {
      const target = targetOf(device);
      if (target && (src.width < target.width || src.height < target.height)) continue;
      let box = initialBox(src, target);
      check(box, src, target, "initial");
      for (let i = 0; i < 2000; i++) {
        const a = rand(), b = rand(), c = rand() * 1.4 - 0.2, d = rand() * 1.4 - 0.2;
        const op = Math.floor(rand() * 4);
        if (op === 0) box = moveBox(box, c - 0.5, d - 0.5);
        else if (op === 1) box = resizeBox(box, handles[Math.floor(rand() * (target ? 4 : 8))], c, d, src, target);
        else if (op === 2) box = drawBox(a, b, c, d, src, target);
        else box = keyBox(box, ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"][Math.floor(rand() * 4)], rand() < 0.5, src, target) ?? box;
        check(box, src, target, `${device} op${op}`);
      }
    }
  }
});

test("initial device box is the centred Fill area; free box is the centre 80%", () => {
  const src = { width: 4000, height: 3000 };
  const b = initialBox(src, targetOf("desktop"));
  assert.ok(Math.abs(b.w - 1) < EPS && Math.abs(b.h * 3000 - 2250) < 1e-6 && Math.abs(b.y * 3000 - 375) < 1e-6);
  assert.deepEqual(initialBox(src, null), { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
});

test("dragging a corner keeps the opposite corner fixed", () => {
  const src = { width: 4000, height: 3000 };
  const b = resizeBox({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, "se", 0.9, 0.8, src, null);
  assert.deepEqual([b.x, b.y, b.w, b.h].map((v) => +v.toFixed(9)), [0.2, 0.2, 0.7, 0.6]);
  const n = resizeBox({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, "nw", 0.1, 0.05, src, null);
  assert.ok(Math.abs(n.x + n.w - 0.7) < EPS && Math.abs(n.y + n.h - 0.7) < EPS);
});

test("free minimum side is the larger of 200px and 6%", () => {
  assert.deepEqual(minSize({ width: 4000, height: 1000 }, null), { w: 0.06, h: 0.2 });
});

test("shift+arrows: right/down grow, left/up shrink, about the centre", () => {
  const src = { width: 4000, height: 3000 };
  const box = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
  const grow = keyBox(box, "ArrowRight", true, src, null)!;
  const shrink = keyBox(box, "ArrowLeft", true, src, null)!;
  assert.ok(grow.w > box.w && shrink.w < box.w);
  assert.ok(Math.abs(grow.x + grow.w / 2 - 0.5) < EPS);
  assert.ok(keyBox(box, "ArrowDown", true, src, null)!.h > box.h && keyBox(box, "ArrowUp", true, src, null)!.h < box.h);
  assert.ok(Math.abs(keyBox(box, "ArrowRight", false, src, null)!.x - 0.31) < EPS);
  assert.equal(keyBox(box, "a", false, src, null), null);
});

test("invalid query values are rejected, valid ones pass", () => {
  const q = (s: string) => parseCropQuery(new URLSearchParams(s));
  for (const bad of [
    "", "x=0.1&y=0.1&w=0.5", "x=a&y=0&w=1&h=1", "x=&y=0&w=1&h=1", "x=0&y=0&w=Infinity&h=1", "x=NaN&y=0&w=1&h=1",
    "x=-0.1&y=0&w=0.5&h=0.5", "x=0.6&y=0&w=0.5&h=0.5", "x=0&y=0.6&w=0.5&h=0.5", "x=0&y=0&w=0&h=0.5", "x=0&y=0&w=0.5&h=-1",
    "device=tv&x=0&y=0&w=1&h=1", "device=&x=0&y=0&w=1&h=1",
  ]) assert.equal(q(bad).ok, false, bad);
  assert.equal(q("x=0.1&y=0.2&w=0.5&h=0.4").ok, true);
  const d = q("device=desktop&x=0&y=0&w=1&h=1");
  assert.ok(d.ok && d.device === "desktop");
});

test("size check allows 0.5% rounding and pixel rects stay inside", () => {
  const t = targetOf("desktop");
  assert.equal(bigEnough({ width: 2548, height: 1433 }, t), true);
  assert.equal(bigEnough({ width: 2500, height: 1440 }, t), false);
  assert.equal(bigEnough({ width: 1, height: 1 }, null), true);
  const r = cropPixels({ x: 0.9999, y: 0.9999, w: 0.5, h: 0.5 }, { width: 100, height: 100 });
  assert.ok(r.left + r.width <= 100 && r.top + r.height <= 100 && r.width >= 1);
});

test("a loaded image of a different shape overrides the DB size", () => {
  const db = { width: 4000, height: 3000 };
  assert.deepEqual(effectiveSize(db, { width: 800, height: 601 }), db);
  assert.deepEqual(effectiveSize(db, { width: 600, height: 800 }), { width: 3000, height: 4000 });
  assert.ok(Math.abs(stageRatio(db, { width: 600, height: 800 }) - 0.75) < EPS);
  assert.ok(Math.abs(stageRatio(db, { width: 800, height: 600 }) - 4 / 3) < EPS);
});
