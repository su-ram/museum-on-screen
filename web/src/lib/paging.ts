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

export const MAX_SEED = 2147483647;

/** A shuffle seed (1..2147483647) from a time in ms. Times 1 ms apart always give different seeds. */
export function seedFromTime(ms: number): number {
  const n = Number.isFinite(ms) ? Math.floor(ms) : 0;
  return (((n % MAX_SEED) + MAX_SEED) % MAX_SEED) + 1;
}

/** Reads a `shuffle` value from the URL; anything but an integer in 1..2147483647 counts as missing. */
export function parseSeed(v: string | undefined | null): number | undefined {
  if (!v || !/^[1-9]\d{0,9}$/.test(v)) return undefined;
  const n = Number(v);
  return n <= MAX_SEED ? n : undefined;
}

/** sessionStorage key: path of the artwork opened from the gallery (lets "← 갤러리" go back). */
export const GALLERY_FROM_KEY = "gallery-from";

const BASE = "http://local.invalid";
function editQuery(url: string, edit: (p: URLSearchParams) => void) {
  const u = new URL(url, BASE);
  edit(u.searchParams);
  return u.pathname + u.search + u.hash;
}

/** `url` (path + query + #hash) with `shuffle` set; everything else stays. */
export const withShuffle = (url: string, seed: number) => editQuery(url, (p) => p.set("shuffle", String(seed)));

/** `url` (path + query + #hash) without `shuffle`; everything else stays. */
export const withoutShuffle = (url: string) => editQuery(url, (p) => p.delete("shuffle"));
