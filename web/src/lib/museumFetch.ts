/** Per-museum download limits and a fetch that always finishes (or fails with a visitor-friendly reason). */

export type Limits = {
  /** Until the museum answers at all. Some museums build the full-size image on request, so this is generous. */
  headersMs: number;
  /** Longest pause while the file is arriving. */
  idleMs: number;
  /** Whole download, when the server has to hold the file to make a wallpaper. */
  totalMs: number;
  maxBytes: number;
};

const DEFAULT_LIMITS: Limits = { headersMs: 30_000, idleMs: 20_000, totalMs: 60_000, maxBytes: 150 * 1024 * 1024 };

/** Museums that serve very large originals get more room. Unknown museums use the default. */
export const MUSEUM_LIMITS: Record<string, Partial<Limits>> = {
  rijks: { totalMs: 90_000 },
  nga: { totalMs: 90_000 },
  smk: { totalMs: 90_000 },
};

export function limitsFor(museum: string | undefined): Limits {
  return { ...DEFAULT_LIMITS, ...(museum ? MUSEUM_LIMITS[museum] : {}) };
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

/** An open museum response. `within` runs one step and aborts the download when that step takes too long. */
export interface MuseumDownload {
  res: Response;
  within<T>(ms: number, step: () => Promise<T>): Promise<T>;
  cancel(): void;
}

/** fetch() that gives up when the response headers don't arrive within headersMs. */
export async function openMuseumFile(url: string, init: RequestInit, limits: Limits): Promise<MuseumDownload> {
  const ctrl = new AbortController();
  const within = async <T>(ms: number, step: () => Promise<T>): Promise<T> => {
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
    try {
      return await step();
    } catch {
      throw fail(timedOut ? "timeout" : "unreachable");
    } finally {
      clearTimeout(timer);
    }
  };
  const res = await within(limits.headersMs, () => fetch(url, { ...init, signal: ctrl.signal }));
  return { res, within, cancel: () => ctrl.abort() };
}

/** Reads the whole body into memory, with the total and idle deadlines and the byte cap enforced on the way. */
export async function readLimited(file: MuseumDownload, limits: Limits): Promise<Buffer> {
  const tooLarge = () => { file.cancel(); return fail("too_large"); };
  if (Number(file.res.headers.get("content-length") ?? 0) > limits.maxBytes) throw tooLarge();
  const reader = file.res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const end = Date.now() + limits.totalMs;
  for (;;) {
    const { done, value } = await file.within(Math.max(0, Math.min(limits.idleMs, end - Date.now())), () => reader.read());
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > limits.maxBytes) throw tooLarge(); // content-length can be missing or wrong
    chunks.push(value);
  }
}

/**
 * Passes the body on to the visitor and errors out when the museum stops sending. Only the wait for the
 * museum is timed, so a large file on a slow connection can take as long as it needs.
 */
export function streamLimited(file: MuseumDownload, limits: Limits): ReadableStream<Uint8Array> {
  const reader = file.res.body!.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      const { done, value } = await file.within(limits.idleMs, () => reader.read());
      if (done) c.close(); else c.enqueue(value);
    },
    cancel() { file.cancel(); },
  });
}
