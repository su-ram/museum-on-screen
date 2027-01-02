import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { cropJpeg, orientedSize } from "../src/lib/cropImage.ts";

// Every pixel tells where it came from: red = x, green = y.
const W = 2000, H = 1000;
const raw = Buffer.alloc(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set([(x / W) * 255, (y / H) * 255, 128], (y * W + x) * 3);
const map = () => sharp(raw, { raw: { width: W, height: H, channels: 3 } });

async function corners(jpeg: Buffer) {
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [data[(y * info.width + x) * 3]! / 255, data[(y * info.width + x) * 3 + 1]! / 255];
  return { width: info.width, height: info.height, first: at(2, 2), last: at(info.width - 3, info.height - 3) };
}
const close = (a: number[], b: number[]) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 0.02, `${a} != ${b}`));
const rect = { x: 0.25, y: 0.5, w: 0.5, h: 0.3 };

test("cuts exactly the chosen area at the original's own pixels", async () => {
  const input = await map().png().toBuffer();
  const c = await corners(await cropJpeg(input, await orientedSize(input), rect, null));
  assert.deepEqual([c.width, c.height], [1000, 300]);
  close(c.first, [0.25, 0.5]);
  close(c.last, [0.75, 0.8]);
});

test("scales the chosen area to the screen's size", async () => {
  const input = await map().png().toBuffer();
  const c = await corners(await cropJpeg(input, await orientedSize(input), rect, { width: 500, height: 150 }));
  assert.deepEqual([c.width, c.height], [500, 150]);
  close(c.first, [0.25, 0.5]);
  close(c.last, [0.75, 0.8]);
});

test("counts from the corner the visitor sees when the file is stored rotated", async () => {
  // Stored turned on its side, with the EXIF note that says how to turn it back.
  const input = await sharp(await map().rotate(-90).png().toBuffer()).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
  const size = await orientedSize(input);
  assert.deepEqual(size, { width: W, height: H });
  const c = await corners(await cropJpeg(input, size, rect, null));
  assert.deepEqual([c.width, c.height], [1000, 300]);
  close(c.first, [0.25, 0.5]);
  close(c.last, [0.75, 0.8]);
});
