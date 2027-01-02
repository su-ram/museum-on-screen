import { test } from "node:test";
import assert from "node:assert/strict";
import { bigEnough, fetchImageSize, imageSizeFromHeader, matchesClassification, metArtist, parseClassifications } from "../src/museums/met-asia.js";

test("classification filter: none keeps all, otherwise matches chosen kinds only", () => {
  assert.equal(matchesClassification("Ceramics", []), true);
  const w = parseClassifications("Paintings, Prints");
  assert.equal(matchesClassification("Paintings", w), true);
  assert.equal(matchesClassification("Paintings-Ink on paper", w), true);
  assert.equal(matchesClassification("Prints", w), true);
  assert.equal(matchesClassification("Ceramics", w), false);
  assert.equal(matchesClassification("Calligraphy", w), false);
  assert.equal(matchesClassification("Calligraphy", parseClassifications("calligraphy")), true);
  assert.equal(matchesClassification(undefined, w), false);
});

test("artist falls back to culture, then Unknown", () => {
  assert.equal(metArtist({ artistDisplayName: "Hokusai", culture: "Japan" }), "Hokusai");
  assert.equal(metArtist({ artistDisplayName: "", culture: "Japan" }), "Japan");
  assert.equal(metArtist({ artistDisplayName: " ", culture: "" }), "Unknown");
  assert.equal(metArtist({}), "Unknown");
});

const jpeg = (w: number, h: number) => Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, // APP0 (len 4)
  0xff, 0xc0, 0x00, 0x0b, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x01, 0, 0,
]);

test("reads JPEG and PNG size from the header", () => {
  assert.deepEqual(imageSizeFromHeader(jpeg(3859, 2594)), { width: 3859, height: 2594 });
  const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47]); new DataView(png.buffer).setUint32(16, 800); new DataView(png.buffer).setUint32(20, 600);
  assert.deepEqual(imageSizeFromHeader(png), { width: 800, height: 600 });
  assert.equal(imageSizeFromHeader(Uint8Array.from([1, 2, 3, 4, 5])), null);
});

test("size rule: some device must be makeable without upscaling in fill mode", () => {
  assert.equal(bigEnough({ width: 3859, height: 2594 }), true);
  assert.equal(bigEnough({ width: 2560, height: 1600 }), true);
  assert.equal(bigEnough({ width: 1440, height: 3200 }), true);
  assert.equal(bigEnough({ width: 1000, height: 800 }), false);
  assert.equal(bigEnough({ width: 5000, height: 900 }), false); // long scroll: too short for any device
  assert.equal(bigEnough(null), false);
});

test("fetchImageSize reads only the start using a fake fetch", async () => {
  let range = "";
  const fake = (async (_u: string, init: RequestInit) => { range = (init.headers as Record<string, string>).Range!; return new Response(jpeg(3000, 2000)); }) as unknown as typeof fetch;
  assert.deepEqual(await fetchImageSize("https://x/y.jpg", { fetchImpl: fake }), { width: 3000, height: 2000 });
  assert.match(range, /^bytes=0-/);
  const bad = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
  assert.equal(await fetchImageSize("https://x/y.jpg", { fetchImpl: bad }), null);
});

test("fetchImageSize asks for more when metadata pushes the size past the first 64 KB", async () => {
  const app = new Uint8Array(4 + 65_533); app.set([0xff, 0xe1, 0xff, 0xff]); // one full-length metadata block
  const file = new Uint8Array([0xff, 0xd8, ...app, ...app, ...jpeg(4000, 3000).slice(8)]);
  const asked: string[] = [];
  const fake = (async (_u: string, init: RequestInit) => {
    const range = (init.headers as Record<string, string>).Range!;
    asked.push(range);
    return new Response(file.slice(0, Number(range.split("-")[1]) + 1), { status: 206 });
  }) as unknown as typeof fetch;
  assert.deepEqual(await fetchImageSize("https://x/y.jpg", { fetchImpl: fake }), { width: 4000, height: 3000 });
  assert.equal(asked.length, 2);
});

test("fetchImageSize retries a server error, and throws rather than calling the size unknown", async () => {
  let n = 0;
  const once = (async () => (n++ ? new Response(jpeg(3000, 2000)) : new Response("busy", { status: 503 }))) as unknown as typeof fetch;
  assert.deepEqual(await fetchImageSize("https://x/y.jpg", { fetchImpl: once, baseDelayMs: 1 }), { width: 3000, height: 2000 });
  const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  await assert.rejects(fetchImageSize("https://x/y.jpg", { fetchImpl: down, retries: 1, baseDelayMs: 1 }), /fetch failed/);
});
