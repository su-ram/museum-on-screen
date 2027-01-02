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

/** Largest shuffle seed the list API accepts (2^31 - 1, also a prime). */
export const MAX_SEED = 2147483647;

/**
 * Shuffle seed from a time in ms: an integer in 1..MAX_SEED. Multiplying by a number coprime to the prime MAX_SEED
 * is one-to-one, so two times less than MAX_SEED ms (about 24 days) apart never give the same seed.
 */
export function seedFromTime(ms: number): number {
  const x = Math.abs(Math.floor(Number.isFinite(ms) ? ms : 0)) % MAX_SEED;
  return ((x * 48271) % MAX_SEED) + 1;
}

/** A `shuffle` value from the address, or undefined if it is missing or not an integer in 1..MAX_SEED. */
export function parseSeed(v: string | undefined | null): number | undefined {
  if (!v || !/^[1-9]\d{0,9}$/.test(v)) return undefined;
  const n = Number(v);
  return n <= MAX_SEED ? n : undefined;
}

/** Sets `shuffle` in a relative address ("/path?query#hash"); every other condition and the #hash stay. */
export function withShuffle(url: string, seed: number): string {
  return editQuery(url, (p) => p.set("shuffle", String(seed)));
}

/** Removes `shuffle` from a relative address; every other condition and the #hash stay. */
export function withoutShuffle(url: string): string {
  return editQuery(url, (p) => p.delete("shuffle"));
}

function editQuery(url: string, edit: (p: URLSearchParams) => void): string {
  const h = url.indexOf("#");
  const hash = h < 0 ? "" : url.slice(h);
  const rest = h < 0 ? url : url.slice(0, h);
  const q = rest.indexOf("?");
  const path = q < 0 ? rest : rest.slice(0, q);
  const p = new URLSearchParams(q < 0 ? "" : rest.slice(q + 1));
  edit(p);
  const s = p.toString();
  return `${path}${s ? `?${s}` : ""}${hash}`;
}
