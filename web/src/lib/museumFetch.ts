/** Per-museum download limits and a fetch that always finishes (or fails with a visitor-friendly reason). */

export type Limits = { headersMs: number; totalMs: number; maxBytes: number };

const DEFAULT_LIMITS: Limits = { headersMs: 10_000, totalMs: 40_000, maxBytes: 150 * 1024 * 1024 };

/** Museums that are known to be slower get more room. Unknown museums use the default. */
export const MUSEUM_LIMITS: Record<string, Partial<Limits>> = {
  rijks: { headersMs: 15_000, totalMs: 50_000 },
  nga: { headersMs: 15_000, totalMs: 50_000 },
};

export function limitsFor(museum: string | undefined, override: Partial<Limits> = {}): Limits {
  return { ...DEFAULT_LIMITS, ...(museum ? MUSEUM_LIMITS[museum] : {}), ...override };
}

export type FetchFailure = "timeout" | "unreachable" | "too_large";

export class MuseumFetchError extends Error {
  kind: FetchFailure;
  constructor(kind: FetchFailure, message: string) { super(message); this.kind = kind; }
}

export const MESSAGES: Record<FetchFailure, string> = {
  timeout: "미술관 서버가 너무 느려서 제시간에 받지 못했어요. 잠시 후 다시 시도하거나, 미술관 페이지에서 직접 내려받아 주세요.",
  unreachable: "미술관 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요. 계속 안 되면 미술관 서버가 점검 중일 수 있어요.",
  too_large: "원본 파일이 너무 커서 받을 수 없어요. 미술관 페이지에서 직접 내려받아 주세요.",
};

const fail = (kind: FetchFailure) => new MuseumFetchError(kind, MESSAGES[kind]);

/**
 * fetch() whose response headers must arrive within headersMs. The returned `signal` aborts at totalMs
 * (covers the body too), so callers must read the body with it still armed; call `done()` when finished.
 */
export async function fetchLimited(url: string, init: RequestInit, limits: Limits) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = (ms: number) => setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
  const total = timer(limits.totalMs);
  const head = timer(limits.headersMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    clearTimeout(head);
    return {
      res,
      done: () => clearTimeout(total),
      cancel: () => { clearTimeout(total); ctrl.abort(); },
      timedOut: () => timedOut,
    };
  } catch {
    clearTimeout(head);
    clearTimeout(total);
    throw fail(timedOut ? "timeout" : "unreachable");
  }
}

/** Reads a whole body with the total deadline and a byte cap enforced while streaming. */
export async function readLimited(
  res: Response, limits: Limits, handle: { done: () => void; cancel: () => void; timedOut: () => boolean },
): Promise<Buffer> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > limits.maxBytes) { handle.cancel(); throw fail("too_large"); }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = res.body?.getReader();
    if (!reader) return Buffer.alloc(0);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limits.maxBytes) { handle.cancel(); throw fail("too_large"); }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof MuseumFetchError) throw e;
    throw fail(handle.timedOut() ? "timeout" : "unreachable");
  }
  handle.done();
  return Buffer.concat(chunks);
}

/**
 * Wraps a streaming body so that it errors out at the deadline instead of hanging forever.
 * The deadline is already armed inside fetchLimited; this only clears it on normal completion.
 */
export function guardStream(body: ReadableStream<Uint8Array>, handle: { done: () => void; cancel: () => void }) {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const { done, value } = await reader.read();
        if (done) { handle.done(); c.close(); } else c.enqueue(value);
      } catch (e) { handle.cancel(); c.error(e); }
    },
    cancel() { handle.cancel(); return reader.cancel().catch(() => {}); },
  });
}
