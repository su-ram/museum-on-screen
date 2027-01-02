import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { cropImage, CropError } from "../src/lib/cropImage.ts";
import { boxToPixels } from "../src/lib/crop.ts";

/** Picture whose colour encodes position: red grows to the right, green downwards (smooth so JPEG keeps it). */
async function positional(width: number, height: number, orientation?: number) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3;
    raw[i] = Math.round((x / (width - 1)) * 255);
    raw[i + 1] = Math.round((y / (height - 1)) * 255);
    raw[i + 2] = 128;
  }
  let s = sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 100, chromaSubsampling: "4:4:4" });
  if (orientation) s = s.withMetadata({ orientation });
  return s.toBuffer();
}

async function corners(buf: Buffer) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  return { info, tl: at(0, 0), tr: at(info.width - 1, 0), bl: at(0, info.height - 1), br: at(info.width - 1, info.height - 1) };
}
const near = (a: number[], b: number[], tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test("free crop keeps original pixels and the chosen corners", async () => {
  const W = 1000, H = 800;
  const box = { x: 0.2, y: 0.25, w: 0.5, h: 0.5 };
  const out = await cropImage(await positional(W, H), box, null);
  const c = await corners(out);
  assert.equal((await sharp(out).metadata()).format, "jpeg");
  const r = boxToPixels(box, { width: W, height: H });
  assert.deepEqual([c.info.width, c.info.height], [r.width, r.height]);
  const exp = (x: number, y: number) => [(x / (W - 1)) * 255, (y / (H - 1)) * 255, 128];
  assert.ok(near(c.tl, exp(r.left, r.top)), `tl ${c.tl}`);
  assert.ok(near(c.br, exp(r.left + r.width - 1, r.top + r.height - 1)), `br ${c.br}`);
  assert.ok(near(c.tr, exp(r.left + r.width - 1, r.top)));
  assert.ok(near(c.bl, exp(r.left, r.top + r.height - 1)));
});

test("device crop comes out at the device size from the chosen spot", async () => {
  const W = 3000, H = 2000;
  const w = 2560 / W;
  const box = { x: 0.1, y: 0.2, w, h: 1440 / H };
  const out = await cropImage(await positional(W, H), box, "desktop");
  const c = await corners(out);
  assert.deepEqual([c.info.width, c.info.height], [2560, 1440]);
  assert.ok(near(c.tl, [(0.1 * W / (W - 1)) * 255, (0.2 * H / (H - 1)) * 255, 128]));
});

test("too small for the device is refused with 422", async () => {
  await assert.rejects(cropImage(await positional(3000, 2000), { x: 0, y: 0, w: 0.5, h: 0.5 }, "desktop"), (e: unknown) => e instanceof CropError && e.status === 422);
});

test("EXIF-rotated originals are cropped as seen", async () => {
  // Stored 600x400 with orientation 6 (rotate 90° clockwise): shown as 400x600.
  // Stored top-left (red 0, green 0) ends up at the shown top-right; stored bottom-left at shown top-left.
  const stored = await positional(600, 400, 6);
  const out = await cropImage(stored, { x: 0, y: 0, w: 0.5, h: 0.5 }, null);
  const c = await corners(out);
  assert.deepEqual([c.info.width, c.info.height], [200, 300]);
  // Shown top-left = stored bottom-left: red ~0, green ~255.
  assert.ok(near(c.tl, [0, 255, 128], 8), `tl ${c.tl}`);
  // Shown top-right of the crop (x=199 of 400) = stored (x=0, y≈ 400*(1-199/399)): red ~0, green ≈ 128.
  assert.ok(c.tr[0] < 10 && Math.abs(c.tr[1] - 128) < 12, `tr ${c.tr}`);
});
