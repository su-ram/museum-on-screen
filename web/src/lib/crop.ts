/**
 * Geometry of the drag-to-crop box (#107). A Rect is in fractions (0 to 1) of the picture as it is shown, so the same
 * numbers mean the same area on a small preview and on the museum's full-size file.
 */
export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** source = the original's pixels. target = the screen to fill (fixed shape), or null for a free shape. */
export interface CropSpec { source: Size; target: Size | null }

/** Smallest free-shape side: in original pixels, and as a part of the picture so it can still be grabbed. */
const MIN_FREE_PX = 200;
const MIN_FREE_PART = 0.06;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** h / w of the box in fractions, when the shape is fixed. */
const slope = ({ source, target }: CropSpec) =>
  target ? (source.width / source.height) * (target.height / target.width) : null;

function limits(spec: CropSpec) {
  const k = slope(spec);
  if (k && spec.target) {
    // Never smaller than the screen's own pixels, so nothing is upscaled.
    const maxW = Math.min(1, 1 / k);
    const minW = Math.min(spec.target.width / spec.source.width, maxW);
    return { minW, maxW, minH: minW * k, maxH: maxW * k };
  }
  const min = (side: number) => clamp(MIN_FREE_PX / side, MIN_FREE_PART, 1);
  return { minW: min(spec.source.width), maxW: 1, minH: min(spec.source.height), maxH: 1 };
}

/** Largest centred box for a screen (what Fill would cut); 80% of the picture for a free shape. */
export function initialRect(spec: CropSpec): Rect {
  const l = limits(spec);
  const w = spec.target ? l.maxW : Math.max(l.minW, 0.8);
  const h = spec.target ? l.maxH : Math.max(l.minH, 0.8);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

export function moveRect(r: Rect, dx: number, dy: number): Rect {
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
}

/** Drags one corner (or, for a free shape, one side) to a point. The opposite corner or side stays where it is. */
export function resizeRect(spec: CropSpec, r: Rect, handle: Handle, px: number, py: number): Rect {
  const l = limits(spec);
  const k = slope(spec);
  const west = handle.includes("w"), east = handle.includes("e");
  const north = handle.includes("n"), south = handle.includes("s");
  const right = r.x + r.w, bottom = r.y + r.h;
  const roomX = west ? right : 1 - r.x;
  const roomY = north ? bottom : 1 - r.y;
  let w = west ? right - px : east ? px - r.x : r.w;
  let h = north ? bottom - py : south ? py - r.y : r.h;
  if (k) {
    w = clamp(Math.max(w, h / k), l.minW, Math.min(roomX, roomY / k));
    h = w * k;
  } else {
    w = clamp(w, l.minW, roomX);
    h = clamp(h, l.minH, roomY);
  }
  return { x: west ? Math.max(0, right - w) : r.x, y: north ? Math.max(0, bottom - h) : r.y, w, h };
}

/** A new box drawn from one point to another. */
export function drawRect(spec: CropSpec, ax: number, ay: number, px: number, py: number): Rect {
  const l = limits(spec);
  const k = slope(spec);
  let w = Math.abs(px - ax), h = Math.abs(py - ay);
  if (k) {
    w = clamp(Math.max(w, h / k), l.minW, l.maxW);
    h = w * k;
  } else {
    w = clamp(w, l.minW, 1);
    h = clamp(h, l.minH, 1);
  }
  return { x: clamp(px < ax ? ax - w : ax, 0, 1 - w), y: clamp(py < ay ? ay - h : ay, 0, 1 - h), w, h };
}

/** Grows or shrinks around the centre (keyboard). A fixed shape follows whichever side was changed. */
export function growRect(spec: CropSpec, r: Rect, dw: number, dh: number): Rect {
  const l = limits(spec);
  const k = slope(spec);
  const w = clamp(r.w + (k && !dw ? dh / k : dw), l.minW, l.maxW);
  const h = k ? w * k : clamp(r.h + dh, l.minH, l.maxH);
  return { x: clamp(r.x + (r.w - w) / 2, 0, 1 - w), y: clamp(r.y + (r.h - h) / 2, 0, 1 - h), w, h };
}

/** The box in whole pixels of a picture of this size. */
export function toPixels(r: Rect, { width, height }: Size) {
  const left = clamp(Math.round(r.x * width), 0, width - 1);
  const top = clamp(Math.round(r.y * height), 0, height - 1);
  return {
    left, top,
    width: clamp(Math.round(r.w * width), 1, width - left),
    height: clamp(Math.round(r.h * height), 1, height - top),
  };
}

/** True when the area has fewer pixels than the screen needs. Half a percent is left for rounding. */
export const tooSmall = (area: Size, target: Size) =>
  area.width < target.width * 0.995 || area.height < target.height * 0.995;

/**
 * The size stored with a work is sometimes of another file or not rotated. The picture on screen is what the visitor
 * crops, so when the shapes clearly differ, keep the number of pixels but take the shape of the picture.
 */
export function sourceSize(stored: Size, shownRatio: number | null): Size {
  if (!shownRatio || Math.abs(shownRatio / (stored.width / stored.height) - 1) < 0.02) return stored;
  const area = stored.width * stored.height;
  return { width: Math.round(Math.sqrt(area * shownRatio)), height: Math.round(Math.sqrt(area / shownRatio)) };
}

export const cropQuery = (r: Rect) =>
  (["x", "y", "w", "h"] as const).map((k) => `${k}=${Number(r[k].toFixed(6))}`).join("&");

export function parseRect(params: URLSearchParams): Rect | null {
  const [x, y, w, h] = ["x", "y", "w", "h"].map((k) => (params.get(k)?.trim() ? Number(params.get(k)) : NaN));
  const edge = 1 + 1e-5; // the query is rounded to six decimals
  const ok = x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= edge && y + h <= edge; // false for NaN
  return ok ? { x, y, w, h } : null;
}
