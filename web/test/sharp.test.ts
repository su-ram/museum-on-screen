import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";

// sharp is a native module, so a new Node version can break it while everything else still passes.
test("sharp makes a wallpaper-sized JPEG on this Node version", async () => {
  const original = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#3a5" } }).jpeg().toBuffer();
  const out = await sharp(original).rotate().resize(2560, 1600, { fit: "cover" }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
  const { format, width, height } = await sharp(out).metadata();
  assert.deepEqual([format, width, height], ["jpeg", 2560, 1600]);
});
