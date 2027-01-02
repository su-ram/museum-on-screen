// Pure crop-box math, kept free of React and sharp so it can be unit-tested directly.
// A box is stored as fractions (0..1) of the *visible* image, so the same numbers point at the
// same place on a small preview and on the full-size original.
import { DEVICES, type DeviceType } from "./devices.ts";

export interface Box { x: number; y: number; w: number; h: number }
export interface Size { width: number; height: number }
/** The fixed output size of a device box; `null` means a free-shaped box saved at original pixels. */
export type Target = Size | null;
export type Handle = "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

export const KEY_STEP = 0.01;
export const MIN_SIDE_PX = 200;
export const MIN_SIDE_FRACTION = 0.06;
/** Rounding slack allowed when checking that a crop is at least the device size. */
export const SIZE_TOLERANCE = 0.005;
/** The previewed image may differ from the DB size by this much before we trust the image instead. */
export const RATIO_TOLERANCE = 0.02;
/** Slack for numbers that were rounded when written into a URL. */
const BOUNDS_EPS = 1e-4;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export function targetOf(device: DeviceType | null | undefined): Target {
  const d = device ? DEVICES.find((x) => x.type === device) : undefined;
  return d ? { width: d.width, height: d.height } : null;
}

/** Box width / box height in fraction space when the box has the device's pixel shape. */
function ratioK(src: Size, t: Size) {
  return (t.width * src.height) / (t.height * src.width);
}

/** Widest a device box can be while still fitting inside the image. */
function deviceMaxW(src: Size, t: Size) {
  return Math.min(1, ratioK(src, t));
}

export function minSize(src: Size, target: Target): { w: number; h: number } {
  if (target) {
    const k = ratioK(src, target);
    const w = Math.min(deviceMaxW(src, target), Math.max(target.width / src.width, (target.height / src.height) * k));
    return { w, h: w / k };
  }
  return {
    w: Math.min(1, Math.max(MIN_SIDE_PX / src.width, MIN_SIDE_FRACTION)),
    h: Math.min(1, Math.max(MIN_SIDE_PX / src.height, MIN_SIDE_FRACTION)),
  };
}

/** Device: the largest centred box of the device's shape (what Fill cuts). Free: the centre 80%. */
export function initialBox(src: Size, target: Target): Box {
  if (!target) return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  const k = ratioK(src, target);
  const w = deviceMaxW(src, target);
  const h = w / k;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

export function moveBox(box: Box, dx: number, dy: number): Box {
  return { ...box, x: clamp(box.x + dx, 0, 1 - box.w), y: clamp(box.y + dy, 0, 1 - box.h) };
}

/**
 * Grows a box from a fixed anchor point toward (tx, ty), in direction (sx, sy) = ±1.
 * Used both for corner handles and for drawing a new box.
 */
function fromAnchor(ax: number, ay: number, sx: number, sy: number, tx: number, ty: number, src: Size, target: Target): Box {
  const roomX = sx > 0 ? 1 - ax : ax;
  const roomY = sy > 0 ? 1 - ay : ay;
  const dx = Math.max(0, (tx - ax) * sx);
  const dy = Math.max(0, (ty - ay) * sy);
  const min = minSize(src, target);
  let w: number;
  let h: number;
  if (target) {
    const k = ratioK(src, target);
    w = Math.max(dx, dy * k);
    w = Math.min(w, roomX, roomY * k, deviceMaxW(src, target));
    w = Math.max(w, min.w);
    h = w / k;
  } else {
    w = Math.max(min.w, Math.min(dx, roomX));
    h = Math.max(min.h, Math.min(dy, roomY));
  }
  return { x: clamp(sx > 0 ? ax : ax - w, 0, 1 - w), y: clamp(sy > 0 ? ay : ay - h, 0, 1 - h), w, h };
}

/** Drags a handle so that its corner/edge lands on (tx, ty); the opposite side stays where it is. */
export function resizeBox(box: Box, handle: Handle, tx: number, ty: number, src: Size, target: Target): Box {
  const { x, y, w, h } = box;
  const r = x + w;
  const b = y + h;
  switch (handle) {
    case "nw": return fromAnchor(r, b, -1, -1, tx, ty, src, target);
    case "ne": return fromAnchor(x, b, 1, -1, tx, ty, src, target);
    case "sw": return fromAnchor(r, y, -1, 1, tx, ty, src, target);
    case "se": return fromAnchor(x, y, 1, 1, tx, ty, src, target);
  }
  if (target) return box; // device boxes keep their shape, so they only have corner handles
  const min = minSize(src, target);
  switch (handle) {
    case "e": return { ...box, w: clamp(tx, x + min.w, 1) - x };
    case "s": return { ...box, h: clamp(ty, y + min.h, 1) - y };
    case "w": { const nx = clamp(tx, 0, r - min.w); return { ...box, x: nx, w: r - nx }; }
    case "n": { const ny = clamp(ty, 0, b - min.h); return { ...box, y: ny, h: b - ny }; }
  }
  return box;
}

/** A new box drawn by dragging from (ax, ay) to (tx, ty). */
export function drawBox(ax: number, ay: number, tx: number, ty: number, src: Size, target: Target): Box {
  const cx = clamp(ax, 0, 1);
  const cy = clamp(ay, 0, 1);
  return fromAnchor(cx, cy, tx >= cx ? 1 : -1, ty >= cy ? 1 : -1, tx, ty, src, target);
}

/** The corner/edge position a handle sits at, in fractions. */
export function handlePoint(box: Box, handle: Handle): { x: number; y: number } {
  const x = handle.includes("w") ? box.x : handle.includes("e") ? box.x + box.w : box.x + box.w / 2;
  const y = handle.includes("n") ? box.y : handle.includes("s") ? box.y + box.h : box.y + box.h / 2;
  return { x, y };
}

/**
 * Arrow keys move by 1% of the image. With Shift the box is resized about its centre:
 * right/down grow, left/up shrink.
 */
export function keyBox(box: Box, key: string, shift: boolean, src: Size, target: Target): Box | null {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (!dir) return null;
  const [dx, dy] = dir;
  if (!shift) return moveBox(box, dx * KEY_STEP, dy * KEY_STEP);
  const min = minSize(src, target);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let w = box.w;
  let h = box.h;
  if (target) {
    const k = ratioK(src, target);
    w = dx !== 0 ? box.w + dx * KEY_STEP : (box.h + dy * KEY_STEP) * k;
    w = clamp(w, min.w, deviceMaxW(src, target));
    h = w / k;
  } else {
    w = clamp(box.w + dx * KEY_STEP, min.w, 1);
    h = clamp(box.h + dy * KEY_STEP, min.h, 1);
  }
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

export interface PixelRect { left: number; top: number; width: number; height: number }

/** The box in whole source pixels, always inside the image. */
export function cropPixels(box: Box, src: Size): PixelRect {
  const left = clamp(Math.round(box.x * src.width), 0, src.width - 1);
  const top = clamp(Math.round(box.y * src.height), 0, src.height - 1);
  const width = clamp(Math.round(box.w * src.width), 1, src.width - left);
  const height = clamp(Math.round(box.h * src.height), 1, src.height - top);
  return { left, top, width, height };
}

/** True when the crop is at least the device size (within rounding slack), i.e. nothing is upscaled. */
export function bigEnough(rect: Size, target: Target): boolean {
  if (!target) return true;
  return rect.width >= target.width * (1 - SIZE_TOLERANCE) && rect.height >= target.height * (1 - SIZE_TOLERANCE);
}

/** Can a device-shaped crop be made from this source at all? Unknown size → false. */
export function canCrop(src: { width: number | null; height: number | null }, device: DeviceType | null): boolean {
  if (!src.width || !src.height) return false;
  const t = targetOf(device);
  return !t || (src.width >= t.width && src.height >= t.height);
}

/**
 * The pixel size to use for the previewed image. The DB size can be the pre-rotation one,
 * so if the image that actually loaded has a different shape (more than 2%) we follow the image.
 */
export function effectiveSize(db: Size, natural: Size): Size {
  const r = natural.width / natural.height;
  const near = (a: number, b: number) => Math.abs(a / b - 1) <= RATIO_TOLERANCE;
  if (near(db.width / db.height, r)) return db;
  if (near(db.height / db.width, r)) return { width: db.height, height: db.width };
  return { width: db.width, height: Math.max(1, Math.round(db.width / r)) };
}

/** Aspect ratio of the stage: the DB's, unless the loaded image disagrees by more than 2%. */
export function stageRatio(db: Size | null, natural: Size | null): number {
  const dbRatio = db ? db.width / db.height : null;
  const nat = natural ? natural.width / natural.height : null;
  if (nat && (!dbRatio || Math.abs(nat / dbRatio - 1) > RATIO_TOLERANCE)) return nat;
  return dbRatio ?? 4 / 3;
}

export type CropQuery = { ok: true; box: Box; device: DeviceType | null } | { ok: false; error: string };

const num = (v: string | null) => (v !== null && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** Validates `?device=&x=&y=&w=&h=`. Every failure here is a 400. */
export function parseCropQuery(p: URLSearchParams): CropQuery {
  const bad = (error: string): CropQuery => ({ ok: false, error });
  const raw = p.get("device");
  let device: DeviceType | null = null;
  if (raw !== null) {
    const d = DEVICES.find((x) => x.type === raw);
    if (!d) return bad("알 수 없는 기기예요.");
    device = d.type;
  }
  const x = num(p.get("x"));
  const y = num(p.get("y"));
  const w = num(p.get("w"));
  const h = num(p.get("h"));
  if (x === null || y === null || w === null || h === null) return bad("x, y, w, h는 숫자여야 해요.");
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 + BOUNDS_EPS || y + h > 1 + BOUNDS_EPS) return bad("고른 부분이 그림을 벗어나요.");
  return { ok: true, device, box: { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) } };
}
