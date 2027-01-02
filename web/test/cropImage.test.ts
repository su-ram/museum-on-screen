import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { cropImage, CropError } from "../src/lib/cropImage.ts";

// A picture whose colour tells where each pixel is: red grows left→right, green top→bottom.
async function gradient(width: number, height: number, orientation?: number) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3;
    raw[i] = Math.round((x / (width - 1)) * 255);
    raw[i + 1] = Math.round((y / (height - 1)) * 255);
    raw[i + 2] = 128;
  }
  let img = sharp(raw, { raw: { width, height, channels: 3 } });
  if (orientation) img = img.withMetadata({ orientation });
  return img.jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).toBuffer();
}

async function corners(buf: Buffer) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  const i = 3; // stay a few pixels inside the edge
  return { info, tl: at(i, i), tr: at(info.width - 1 - i, i), bl: at(i, info.height - 1 - i), br: at(info.width - 1 - i, info.height - 1 - i) };
}

const near = (got: number[], want: number[], tol = 6) => got.forEach((v, k) => assert.ok(Math.abs(v - want[k]) <= tol, `${got} vs ${want}`));

// What the picture's pixel at fraction (fx, fy) looks like once upright.
async function uprightColour(buf: Buffer, fx: number, fy: number) {
  const { data, info } = await sharp(buf).rotate().raw().toBuffer({ resolveWithObject: true });
  const x = Math.round(fx * (info.width - 1)), y = Math.round(fy * (info.height - 1));
  return [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
}

for (const orientation of [undefined, 6, 3, 8]) {
  test(`free crop corners match the chosen place (EXIF orientation ${orientation ?? "none"})`, async () => {
    const src = await gradient(800, 600, orientation);
    const box = { x: 0.25, y: 0.1, w: 0.5, h: 0.6 };
    const out = await corners(await cropImage(src, box, null));
    const up = (await sharp(src).rotate().toBuffer({ resolveWithObject: true })).info;
    assert.equal(out.info.width, Math.round(0.5 * up.width));
    assert.equal(out.info.height, Math.round(0.6 * up.height));
    const u = async (fx: number, fy: number) => uprightColour(src, fx, fy);
    near(out.tl, await u(0.25, 0.1)); near(out.tr, await u(0.75, 0.1));
    near(out.bl, await u(0.25, 0.7)); near(out.br, await u(0.75, 0.7));
  });
}

test("device crop is saved at the device size and shows the chosen place", async () => {
  const src = await gradient(3000, 2000);
  const w = 2560 / 3000, h = 1440 / 2000;
  const out = await corners(await cropImage(src, { x: 0.1, y: 0.2, w, h }, "desktop"));
  assert.deepEqual([out.info.width, out.info.height], [2560, 1440]);
  near(out.tl, await uprightColour(src, 0.1, 0.2), 8);
  near(out.br, await uprightColour(src, 0.1 + w, 0.2 + h), 8);
});

test("a crop smaller than the device is refused with 422", async () => {
  const src = await gradient(3000, 2000);
  await assert.rejects(cropImage(src, { x: 0, y: 0, w: 0.5, h: 0.5 }, "desktop"), (e: unknown) => e instanceof CropError && e.status === 422);
});

test("unreadable input is refused with 422", async () => {
  await assert.rejects(cropImage(Buffer.from("nope"), { x: 0, y: 0, w: 1, h: 1 }, null), (e: unknown) => e instanceof CropError && e.status === 422);
});
