import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boxFromAnchor, canCropDevice, clampBox, effectiveSize, initialBox, keyBox, moveBox, parseCropParams,
  resizeCenter, resizeCorner, resizeEdge, specFor, tooSmallForDevice, type Box, type Corner, type Edge, type Spec,
} from "../src/lib/crop.ts";
import type { DeviceType } from "../src/lib/devices.ts";

let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const EPS = 1e-9;

function inside(b: Box) {
  assert.ok(b.x >= -EPS && b.y >= -EPS && b.x + b.w <= 1 + EPS && b.y + b.h <= 1 + EPS, `outside: ${JSON.stringify(b)}`);
}
function checkSpec(b: Box, spec: Spec, src: { width: number; height: number }) {
  inside(b);
  assert.ok(b.w >= spec.minW - EPS && b.h >= spec.minH - EPS, `too small: ${JSON.stringify(b)}`);
  if (spec.aspect) assert.ok(Math.abs((b.w * src.width) / (b.h * src.height) - spec.aspect) < 1e-6, "aspect changed");
}

const SOURCES = [{ width: 6000, height: 4000 }, { width: 3000, height: 5000 }, { width: 2560, height: 1440 }, { width: 9000, height: 9000 }];
const DEVS: (DeviceType | null)[] = ["desktop", "mobile", "laptop", "mobile_qhd", null];
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
const EDGES: Edge[] = ["n", "e", "s", "w"];

test("initial box is the centred Fill area", () => {
  const b = initialBox({ width: 4000, height: 3000 }, "desktop");
  assert.ok(Math.abs(b.w - 1) < EPS);
  assert.ok(Math.abs((b.w * 4000) / (b.h * 3000) - 2560 / 1440) < 1e-9);
  assert.deepEqual(initialBox({ width: 4000, height: 3000 }, null), { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
});

test("random dragging keeps boxes inside, in shape and not below the minimum", () => {
  for (const src of SOURCES) for (const dev of DEVS) {
    if (dev && !canCropDevice(src, dev)) continue;
    const spec = specFor(src, dev);
    let b = initialBox(src, dev);
    checkSpec(b, spec, src);
    for (let i = 0; i < 2500; i++) {
      const p = { x: rnd() * 1.6 - 0.3, y: rnd() * 1.6 - 0.3 };
      const r = rnd();
      if (r < 0.25) b = moveBox(b, p.x - 0.5, p.y - 0.5, spec);
      else if (r < 0.55) b = resizeCorner(b, CORNERS[Math.floor(rnd() * 4)], p, spec);
      else if (r < 0.7) b = resizeEdge(b, EDGES[Math.floor(rnd() * 4)], p, spec);
      else if (r < 0.85) b = boxFromAnchor({ x: rnd(), y: rnd() }, p, spec);
      else if (r < 0.95) b = keyBox(b, ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"][Math.floor(rnd() * 4)], rnd() < 0.5, spec)!;
      else b = resizeCenter(b, rnd() - 0.5, rnd() - 0.5, spec);
      checkSpec(b, spec, src);
    }
  }
});

test("corner drag keeps the opposite corner", () => {
  const src = { width: 6000, height: 4000 };
  const spec = specFor(src, null);
  const b = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
  const r = resizeCorner(b, "se", { x: 0.8, y: 0.9 }, spec);
  assert.deepEqual([r.x, r.y], [0.2, 0.2]);
  assert.ok(Math.abs(r.x + r.w - 0.8) < EPS && Math.abs(r.y + r.h - 0.9) < EPS);
  const n = resizeCorner(b, "nw", { x: 0.1, y: 0.05 }, spec);
  assert.ok(Math.abs(n.x + n.w - 0.6) < EPS && Math.abs(n.y + n.h - 0.6) < EPS);
});

test("free minimum is the larger of 200px and 6%", () => {
  const spec = specFor({ width: 6000, height: 1000 }, null);
  assert.equal(spec.minW, 0.06);
  assert.equal(spec.minH, 0.2);
});

test("keyboard: arrows move 1%, shift resizes around the centre", () => {
  const src = { width: 6000, height: 4000 };
  const spec = specFor(src, null);
  const b = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
  assert.ok(Math.abs(keyBox(b, "ArrowRight", false, spec)!.x - 0.31) < EPS);
  const g = keyBox(b, "ArrowRight", true, spec)!;
  assert.ok(g.w > b.w && Math.abs(g.x + g.w / 2 - 0.5) < EPS);
  assert.equal(keyBox(b, "a", false, spec), null);
});

test("clampBox pulls an out-of-range box back", () => {
  const spec = specFor({ width: 4000, height: 3000 }, null);
  inside(clampBox({ x: -1, y: 2, w: 5, h: 0.0001 }, spec));
});

test("effectiveSize follows the picture when the shape differs by over 2%", () => {
  assert.deepEqual(effectiveSize({ width: 4000, height: 3000 }, { width: 400, height: 300 }), { width: 4000, height: 3000 });
  const s = effectiveSize({ width: 4000, height: 3000 }, { width: 300, height: 400 })!;
  assert.ok(Math.abs(s.width / s.height - 0.75) < 0.01);
  assert.equal(effectiveSize({ width: null, height: 3 }, null), null);
});

test("bad query values are all rejected", () => {
  const q = (s: string) => parseCropParams(new URLSearchParams(s));
  assert.equal(q("x=0.1&y=0.2&w=0.5&h=0.4&device=desktop").ok, true);
  assert.equal(q("x=0.1&y=0.2&w=0.5&h=0.4").ok, true);
  for (const bad of [
    "y=0.2&w=0.5&h=0.4", "x=0.1&y=0.2&w=0.5", "x=&y=0.2&w=0.5&h=0.4", "x=a&y=0.2&w=0.5&h=0.4",
    "x=NaN&y=0.2&w=0.5&h=0.4", "x=Infinity&y=0.2&w=0.5&h=0.4", "x=-0.1&y=0.2&w=0.5&h=0.4",
    "x=0.7&y=0.2&w=0.5&h=0.4", "x=0.1&y=0.7&w=0.5&h=0.4", "x=0.1&y=0.2&w=0&h=0.4", "x=0.1&y=0.2&w=0.5&h=-1",
    "x=0.1&y=0.2&w=0.5&h=0.4&device=tv", "x=0.1&y=0.2&w=0.5&h=0.4&device=",
  ]) {
    const r = q(bad);
    assert.equal(r.ok, false, bad);
    if (!r.ok) assert.equal(r.status, 400);
  }
  const edge = q("x=0.5&y=0&w=0.503&h=1");
  assert.ok(edge.ok && edge.box.x + edge.box.w <= 1);
});

test("device minimum allows 0.5% rounding", () => {
  assert.equal(tooSmallForDevice({ width: 2560, height: 1440 }, "desktop"), false);
  assert.equal(tooSmallForDevice({ width: 2550, height: 1433 }, "desktop"), false);
  assert.equal(tooSmallForDevice({ width: 2500, height: 1440 }, "desktop"), true);
});
