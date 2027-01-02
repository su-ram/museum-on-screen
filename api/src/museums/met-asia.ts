import { retryDelay } from "../http.js";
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

const FIRST_BYTES = [65_536, 1_048_576]; // photos edited in Photoshop can carry more than 64 KB of metadata before the size

export interface SizeOptions { fetchImpl?: typeof fetch; throttle?: () => Promise<void>; retries?: number; baseDelayMs?: number }

/**
 * Reads only the start of the image file (HTTP Range) and returns its size; null when the file is gone or has no readable size.
 * Throws when the server doesn't answer properly (dropped connection, timeout, 429, 5xx) after the retries, so the work can be tried again later.
 */
export async function fetchImageSize(url: string, { fetchImpl = fetch, throttle, retries = 3, baseDelayMs = 500 }: SizeOptions = {}): Promise<{ width: number; height: number } | null> {
  for (const bytes of FIRST_BYTES) {
    const head = await readStart(url, bytes, { fetchImpl, throttle, retries, baseDelayMs });
    if (!head) return null;
    const size = imageSizeFromHeader(head);
    if (size) return size;
    if (head.length < bytes) return null; // that was the whole file
  }
  return null;
}

async function readStart(url: string, bytes: number, o: Required<Omit<SizeOptions, "throttle">> & Pick<SizeOptions, "throttle">): Promise<Uint8Array | null> {
  for (let attempt = 0; ; attempt++) {
    await o.throttle?.();
    let reason: string;
    let retryAfter: string | null = null;
    try {
      const res = await o.fetchImpl(url, { headers: { Range: `bytes=0-${bytes - 1}`, "User-Agent": "museum-on-screen/0.1" }, signal: AbortSignal.timeout(30_000) });
      if (res.ok) return await firstBytes(res, bytes);
      await res.body?.cancel();
      if (res.status !== 429 && res.status < 500) return null;
      reason = `HTTP ${res.status}`;
      retryAfter = res.headers.get("retry-after");
    } catch (e) { reason = (e as Error).message; }
    if (attempt >= o.retries) throw new Error(`image size: ${reason} for ${url} (${attempt + 1} tries)`);
    await new Promise((r) => setTimeout(r, retryDelay(attempt, retryAfter, o.baseDelayMs)));
  }
}

/** A server may ignore Range and send the whole file; stop after the first bytes anyway. */
async function firstBytes(res: Response, bytes: number): Promise<Uint8Array> {
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (n < bytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length;
  }
  await reader.cancel().catch(() => {});
  return new Uint8Array(Buffer.concat(chunks));
}
