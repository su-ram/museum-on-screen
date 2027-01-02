import { test } from "node:test";
import assert from "node:assert/strict";
import { cropQuery, drawRect, growRect, initialRect, moveRect, parseRect, resizeRect, sourceSize, tooSmall, toPixels, type CropSpec, type Handle, type Rect } from "../src/lib/crop.ts";
import { DEVICES } from "../src/lib/devices.ts";

const source = { width: 6000, height: 4000 };
const desktop: CropSpec = { source, target: { width: 2560, height: 1440 } };
const phone: CropSpec = { source, target: { width: 1290, height: 2796 } };
const free: CropSpec = { source, target: null };
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const shape = (r: Rect) => (r.w * source.width) / (r.h * source.height);
const inside = (r: Rect) => assert.ok(r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9, JSON.stringify(r));

test("the first box is the centred area Fill would use", () => {
  const d = initialRect(desktop);
  near(d.w, 1); near(d.x, 0); near(shape(d), 16 / 9); near(d.y, (1 - d.h) / 2);
  const p = initialRect(phone);
  near(p.h, 1); near(shape(p), 1290 / 2796); near(p.x, (1 - p.w) / 2);
});

test("moving stops at the edges and keeps the size", () => {
  const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  assert.deepEqual(moveRect(r, -1, 1), { x: 0, y: 0.5, w: 0.5, h: 0.5 });
});

test("dragging a corner leaves the opposite corner in place", () => {
  const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  const n = resizeRect(free, r, "nw", 0.1, 0.4);
  near(n.x, 0.1); near(n.y, 0.4); near(n.x + n.w, 0.7); near(n.y + n.h, 0.7);
  const e = resizeRect(free, r, "e", 0.9, 0);
  near(e.w, 0.7); near(e.h, 0.5); near(e.y, 0.2);
});

test("whatever is dragged, the box stays inside, keeps its shape and is never upscaled", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const any = () => rnd() * 3 - 1; // also far outside the picture
  for (const spec of [free, ...DEVICES.map((target) => ({ source, target }))]) {
    const handles: Handle[] = spec.target ? ["nw", "ne", "se", "sw"] : ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
    let r = initialRect(spec);
    for (let i = 0; i < 3000; i++) {
      const step = Math.floor(rnd() * 4);
      if (step === 0) r = moveRect(r, any(), any());
      if (step === 1) r = resizeRect(spec, r, handles[Math.floor(rnd() * handles.length)]!, any(), any());
      if (step === 2) r = drawRect(spec, rnd(), rnd(), any(), any());
      if (step === 3) r = growRect(spec, r, (rnd() - 0.5) / 5, (rnd() - 0.5) / 5);
      inside(r);
      if (spec.target) {
        near(shape(r), spec.target.width / spec.target.height, 1e-6);
        assert.ok(!tooSmall(toPixels(r, source), spec.target));
      } else {
        assert.ok(r.w >= 0.06 - 1e-9 && r.h >= 0.06 - 1e-9);
      }
    }
  }
});

test("a picture just big enough for the screen has one box", () => {
  const exact: CropSpec = { source: { width: 2560, height: 1440 }, target: { width: 2560, height: 1440 } };
  const r = initialRect(exact);
  assert.deepEqual(resizeRect(exact, r, "se", 0.3, 0.3), r);
});

test("the address carries the box to the server unchanged", () => {
  const r = { x: 0.123456, y: 0, w: 0.5, h: 0.333333 };
  assert.deepEqual(parseRect(new URLSearchParams(cropQuery(r))), r);
});

test("bad boxes are refused", () => {
  for (const q of ["", "x=0&y=0&w=1", "x=0&y=0&w=&h=1", "x=a&y=0&w=1&h=1", "x=-0.1&y=0&w=1&h=1", "x=0.6&y=0&w=0.5&h=1", "x=0&y=0&w=0&h=1", "x=0&y=0&w=Infinity&h=1"]) {
    assert.equal(parseRect(new URLSearchParams(q)), null, q);
  }
});

test("a stored size that was not rotated takes the shape of the shown picture", () => {
  assert.deepEqual(sourceSize(source, 4000 / 6000), { width: 4000, height: 6000 });
  assert.equal(sourceSize(source, 1.505), source); // rounding of a small preview
  assert.equal(sourceSize(source, null), source);
});
