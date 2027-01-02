/** Pure paging helpers for the gallery (kept dependency-free so they can be unit-tested). */

/** Keeps a (possibly estimated or missing) total consistent with the rows actually returned for a page. */
export function fixTotal(count: number | null, from: number, got: number, pageSize: number) {
  if (got === 0) return count ?? 0; // past the end (or empty result)
  if (got < pageSize) return from + got; // last page: the exact total is known
  return count != null && count >= from + got ? count : from + got + 1; // more rows may follow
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
