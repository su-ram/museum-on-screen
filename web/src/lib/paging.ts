/** Pure paging helpers for the gallery (kept dependency-free so they can be unit-tested). */

/** Keeps a (possibly estimated, remembered or missing) total consistent with the rows actually returned for a page. */
export function fixTotal(count: number | null, from: number, got: number, hasMore: boolean) {
  if (hasMore) return Math.max(count ?? 0, from + got + 1);
  return got ? from + got : count ?? 0; // on the last page the exact total is known
}

/** One keyset query: rows with id in (gt|gte, lt) ordered asc/desc, at most the remaining page size. */
export interface Step { gt?: string; gte?: string; lt?: string; asc: boolean }

/**
 * Steps (run in order until the page is full) that read a page AFTER `after` in the stable id order.
 * With a `start` id the order is rotated: [id >= start] then [id < start] (wrapping), so a seed picks the start
 * point without counting rows.
 */
export function planAfter(start: string | null, after: string | null): Step[] {
  if (!start) return [{ gt: after ?? undefined, asc: true }];
  if (!after) return [{ gte: start, asc: true }, { lt: start, asc: true }];
  if (after >= start) return [{ gt: after, asc: true }, { lt: start, asc: true }];
  return [{ gt: after, lt: start, asc: true }];
}

/** Steps that read the page BEFORE `before` (results come back descending; the caller reverses them). */
export function planBefore(start: string | null, before: string): Step[] {
  if (!start) return [{ lt: before, asc: false }];
  if (before >= start) return [{ gte: start, lt: before, asc: false }];
  return [{ lt: before, asc: false }, { gte: start, asc: false }];
}

/** Deterministic UUID-shaped start point for a seed (`rand` is a 0..1 generator). */
export function seedStart(rand: () => number): string {
  let h = "";
  for (let i = 0; i < 32; i++) h += Math.floor(rand() * 16).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const isUuid = (s: string | undefined): s is string => !!s && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Small TTL cache (per server process) for filter counts. */
export function ttlCache<T>(ttlMs: number, now: () => number = Date.now) {
  const m = new Map<string, { v: T; exp: number }>();
  return {
    get(k: string): T | undefined {
      const e = m.get(k);
      if (!e) return undefined;
      if (e.exp <= now()) { m.delete(k); return undefined; }
      return e.v;
    },
    set(k: string, v: T) {
      if (m.size > 500) m.clear();
      m.set(k, { v, exp: now() + ttlMs });
    },
  };
}

/** Largest seed `listParams` accepts (a 31-bit signed integer). */
export const MAX_SEED = 2147483647;

/** A shuffle seed from a clock reading: an integer in 1..2147483647 that changes with every millisecond. */
export function seedFromTime(now: number = Date.now()): number {
  const n = Math.floor(Math.abs(Number.isFinite(now) ? now : 0));
  return (n % MAX_SEED) + 1;
}

/** Parses a `shuffle` value from the URL; undefined unless it is an integer in 1..2147483647. */
export function parseSeed(s: string | null | undefined): number | undefined {
  if (!s || !/^\d{1,10}$/.test(s)) return undefined;
  const n = Number(s);
  return n >= 1 && n <= MAX_SEED ? n : undefined;
}

function splitUrl(url: string) {
  const h = url.indexOf("#");
  const hash = h < 0 ? "" : url.slice(h);
  const rest = h < 0 ? url : url.slice(0, h);
  const q = rest.indexOf("?");
  return { path: q < 0 ? rest : rest.slice(0, q), params: new URLSearchParams(q < 0 ? "" : rest.slice(q + 1)), hash };
}
function joinUrl(path: string, params: URLSearchParams, hash: string) {
  const qs = params.toString();
  return `${path}${qs ? `?${qs}` : ""}${hash}`;
}

/** Sets `shuffle` on a relative URL, keeping other parameters and the #hash. */
export function withShuffle(url: string, seed: number): string {
  const { path, params, hash } = splitUrl(url);
  params.set("shuffle", String(seed));
  return joinUrl(path, params, hash);
}

/** Removes `shuffle` from a relative URL, keeping other parameters and the #hash. */
export function withoutShuffle(url: string): string {
  const { path, params, hash } = splitUrl(url);
  params.delete("shuffle");
  return joinUrl(path, params, hash);
}
