import { DEVICES, type DeviceType } from "./devices.ts";

/** Crop box as fractions (0..1) of the whole visible image, so any preview size maps to the same spot. */
export interface Box { x: number; y: number; w: number; h: number }
export interface Size { width: number; height: number }
export interface Point { x: number; y: number }
export type Corner = "nw" | "ne" | "sw" | "se";
export type Edge = "n" | "e" | "s" | "w";

/** aspect: fixed pixel ratio (w/h) of a device box, or null for a free box. minW/minH are fractions. */
export interface Spec { aspect: number | null; minW: number; minH: number; k: number }

export const FREE_MIN_PX = 200;
export const FREE_MIN_FRACTION = 0.06;
export const TOLERANCE = 0.005;
export const CLICK_SLOP_PX = 6;
export const KEY_STEP = 0.01;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function deviceSize(device: DeviceType): Size {
  const d = DEVICES.find((x) => x.type === device)!;
  return { width: d.width, height: d.height };
}

/** Constraints for a box on an image of `src` pixels. `device` null = free box. */
export function specFor(src: Size, device: DeviceType | null): Spec {
  if (device) {
    const d = deviceSize(device);
    const aspect = d.width / d.height;
    const minW = Math.min(1, d.width / src.width);
    const minH = Math.min(1, d.height / src.height);
    return { aspect, minW, minH, k: (aspect * src.height) / src.width };
  }
  return {
    aspect: null,
    minW: Math.min(1, Math.max(FREE_MIN_PX / src.width, FREE_MIN_FRACTION)),
    minH: Math.min(1, Math.max(FREE_MIN_PX / src.height, FREE_MIN_FRACTION)),
    k: 1,
  };
}

/** A device box can be made only if the device fits inside the original without upscaling. */
export function canCropDevice(src: { width: number | null; height: number | null }, device: DeviceType): boolean {
  if (!src.width || !src.height) return false;
  const d = deviceSize(device);
  return d.width <= src.width && d.height <= src.height;
}

/** Largest centred box of the device's shape (what Fill cuts), or the middle 80% when free. */
export function initialBox(src: Size, device: DeviceType | null): Box {
  if (!device) return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  const { k } = specFor(src, device);
  let w = 1, h = 1 / k;
  if (h > 1) { h = 1; w = k; }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Keeps a box inside the image and no smaller than the minimum (keeps the shape of device boxes). */
export function clampBox(b: Box, spec: Spec): Box {
  let w = b.w, h = b.h;
  if (spec.aspect) {
    const maxW = Math.min(1, spec.k);
    w = clamp(w, spec.minW, Math.max(spec.minW, maxW));
    h = w / spec.k;
  } else {
    w = clamp(w, spec.minW, 1);
    h = clamp(h, spec.minH, 1);
  }
  return { x: clamp(b.x, 0, 1 - w), y: clamp(b.y, 0, 1 - h), w, h };
}

export function moveBox(b: Box, dx: number, dy: number, spec: Spec): Box {
  return clampBox({ ...b, x: b.x + dx, y: b.y + dy }, spec);
}

/** Box spanned by a fixed anchor point and a moving pointer (both in 0..1). Used for corners and drawing anew. */
export function boxFromAnchor(anchor: Point, pointer: Point, spec: Spec): Box {
  const ax = clamp(anchor.x, 0, 1), ay = clamp(anchor.y, 0, 1);
  const px = clamp(pointer.x, 0, 1), py = clamp(pointer.y, 0, 1);
  let sx = px >= ax ? 1 : -1, sy = py >= ay ? 1 : -1;
  const room = (a: number, s: number, _axis: "x" | "y") => (s > 0 ? 1 - a : a);
  let w: number, h: number;
  if (spec.aspect) {
    const k = spec.k;
    const minW = Math.max(spec.minW, spec.minH * k);
    // Flip towards the side that has room for at least the minimum size.
    if (room(ax, sx, "x") < minW) sx = -sx;
    if (room(ay, sy, "y") < minW / k) sy = -sy;
    const maxW = Math.min(room(ax, sx, "x"), room(ay, sy, "y") * k);
    w = clamp(Math.max(Math.abs(px - ax), Math.abs(py - ay) * k), Math.min(minW, maxW), maxW);
    h = w / k;
  } else {
    if (room(ax, sx, "x") < spec.minW) sx = -sx;
    if (room(ay, sy, "y") < spec.minH) sy = -sy;
    w = clamp(Math.abs(px - ax), spec.minW, room(ax, sx, "x"));
    h = clamp(Math.abs(py - ay), spec.minH, room(ay, sy, "y"));
  }
  // When the anchor is too close to the edges for even the minimum size, slide the box back inside.
  return clampBox({ x: sx > 0 ? ax : ax - w, y: sy > 0 ? ay : ay - h, w, h }, spec);
}

/** Drag a corner: the opposite corner stays put. */
export function resizeCorner(b: Box, corner: Corner, pointer: Point, spec: Spec): Box {
  const anchor = { x: corner.includes("w") ? b.x + b.w : b.x, y: corner.includes("n") ? b.y + b.h : b.y };
  return boxFromAnchor(anchor, pointer, spec);
}

/** Drag a side (free boxes only): the opposite side stays put. */
export function resizeEdge(b: Box, edge: Edge, pointer: Point, spec: Spec): Box {
  if (spec.aspect) return b;
  const px = clamp(pointer.x, 0, 1), py = clamp(pointer.y, 0, 1);
  let { x, y, w, h } = b;
  if (edge === "e") w = clamp(px - x, spec.minW, 1 - x);
  else if (edge === "w") { const r = x + w; x = clamp(px, 0, r - spec.minW); w = r - x; }
  else if (edge === "s") h = clamp(py - y, spec.minH, 1 - y);
  else { const btm = y + h; y = clamp(py, 0, btm - spec.minH); h = btm - y; }
  return { x, y, w, h };
}

/** Grow/shrink around the centre. dw/dh are changes in fraction of the image (dh ignored for device boxes). */
export function resizeCenter(b: Box, dw: number, dh: number, spec: Spec): Box {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  let w = b.w + dw, h = b.h + dh;
  if (spec.aspect) { h = w / spec.k; }
  const c = clampBox({ x: cx - w / 2, y: cy - h / 2, w, h }, spec);
  return c;
}

/** Arrow-key handling. Returns null for keys we don't handle. */
export function keyBox(b: Box, key: string, shift: boolean, spec: Spec): Box | null {
  const dir: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const d = dir[key];
  if (!d) return null;
  if (!shift) return moveBox(b, d[0] * KEY_STEP, d[1] * KEY_STEP, spec);
  // Right/Up grow, Left/Down shrink; 1% of the image on each side.
  const grow = d[0] > 0 || d[1] < 0 ? 1 : -1;
  const horizontal = d[0] !== 0;
  const step = 2 * KEY_STEP * grow;
  return resizeCenter(b, spec.aspect || horizontal ? step : 0, spec.aspect || !horizontal ? step : 0, spec);
}

/** Pixel rectangle of a box on an image of `src` pixels, always inside the image. */
export function boxToPixels(b: Box, src: Size) {
  const left = clamp(Math.round(b.x * src.width), 0, src.width - 1);
  const top = clamp(Math.round(b.y * src.height), 0, src.height - 1);
  const width = clamp(Math.round(b.w * src.width), 1, src.width - left);
  const height = clamp(Math.round(b.h * src.height), 1, src.height - top);
  return { left, top, width, height };
}

/** The picture we see may differ from the DB size (rotated); trust the loaded picture when they differ over 2%. */
export function effectiveSize(db: { width: number | null; height: number | null }, shown: Size | null): Size | null {
  if (!db.width || !db.height) return null;
  if (shown && shown.width > 0 && shown.height > 0) {
    const a = shown.width / shown.height, b = db.width / db.height;
    if (Math.abs(a - b) / b > 0.02) {
      // Keep the pixel count (the file is the same), follow the picture's shape.
      const pixels = db.width * db.height;
      const height = Math.sqrt(pixels / a);
      return { width: Math.round(height * a), height: Math.round(height) };
    }
  }
  return { width: db.width, height: db.height };
}

export type CropParse = { ok: true; box: Box; device: DeviceType | null } | { ok: false; status: 400; error: string };

/** Validates the crop query string. Values up to 0.5% past the image edge are tolerated and pulled back in. */
export function parseCropParams(q: URLSearchParams): CropParse {
  const bad = (error: string): CropParse => ({ ok: false, status: 400, error });
  const n: Record<string, number> = {};
  for (const key of ["x", "y", "w", "h"]) {
    const raw = q.get(key);
    if (raw === null || raw.trim() === "") return bad(`${key} 값이 없어요.`);
    const v = Number(raw);
    if (!Number.isFinite(v)) return bad(`${key} 값이 숫자가 아니에요.`);
    n[key] = v;
  }
  const { x, y, w, h } = n;
  if (x < -TOLERANCE || y < -TOLERANCE || w <= 0 || h <= 0 || x + w > 1 + TOLERANCE || y + h > 1 + TOLERANCE) {
    return bad("고른 부분이 그림을 벗어났어요.");
  }
  const cx = clamp(x, 0, 1), cy = clamp(y, 0, 1);
  const box = { x: cx, y: cy, w: Math.min(w, 1 - cx), h: Math.min(h, 1 - cy) };
  const dev = q.get("device");
  if (dev === null) return { ok: true, box, device: null };
  const found = DEVICES.find((d) => d.type === dev);
  if (!found) return bad("모르는 기기예요.");
  return { ok: true, box, device: found.type };
}

/** True when the chosen pixels are smaller than the device (beyond the 0.5% rounding allowance). */
export function tooSmallForDevice(pixels: { width: number; height: number }, device: DeviceType): boolean {
  const d = deviceSize(device);
  return pixels.width < d.width * (1 - TOLERANCE) || pixels.height < d.height * (1 - TOLERANCE);
}
