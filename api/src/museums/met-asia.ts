import { PRESETS } from "../presets.js";

/** Classification filter for --met-classification (case-insensitive; a "|" or "," separates several). */
export function parseClassifications(raw: string | undefined): string[] {
  return (raw ?? "").split(/[,|]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** The Met writes e.g. "Paintings", "Prints", "Calligraphy", "Paintings-Ink on paper". No filter = keep all. */
export function matchesClassification(classification: string | undefined, wanted: string[]): boolean {
  if (!wanted.length) return true;
  const c = (classification ?? "").trim().toLowerCase();
  return wanted.some((w) => c === w || c === `${w}s` || `${c}s` === w || c.startsWith(`${w}-`) || c.startsWith(`${w}s-`));
}

/** Label used for the per-kind counts: the first part of the classification ("Paintings-Ink" → "Paintings"). */
export function classificationLabel(classification: string | undefined): string {
  return (classification ?? "").split("-")[0]!.trim() || "(none)";
}

/** Artist name, else the culture (e.g. "Japan"), else "Unknown". */
export function metArtist(o: { artistDisplayName?: string; culture?: string }): string {
  return o.artistDisplayName?.trim() || o.culture?.trim() || "Unknown";
}

/** Width/height from the first bytes of a JPEG or PNG; null if not found in them. */
export function imageSizeFromHeader(b: Uint8Array): { width: number; height: number } | null {
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    }
    i += 2 + len;
  }
  return null;
}

/** True if at least one device preset can be made in fill mode without upscaling. */
export function bigEnough(size: { width: number; height: number } | null): boolean {
  if (!size || !size.width || !size.height) return false;
  return Object.values(PRESETS).some((d) => Math.max(d.width / size.width, d.height / size.height) <= 1);
}

/** Reads only the start of the image file (HTTP Range) and returns its size. `fetchImpl` is injectable for tests. */
export async function fetchImageSize(url: string, fetchImpl: typeof fetch = fetch, bytes = 65_536): Promise<{ width: number; height: number } | null> {
  try {
    const res = await fetchImpl(url, { headers: { Range: `bytes=0-${bytes - 1}`, "User-Agent": "museum-on-screen/0.1" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) { await res.body?.cancel(); return null; }
    const reader = res.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let n = 0;
    while (n < bytes) { // a server may ignore Range; stop after the first bytes anyway
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); n += value.length;
    }
    await reader.cancel().catch(() => {});
    const buf = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    return imageSizeFromHeader(buf);
  } catch { return null; }
}
