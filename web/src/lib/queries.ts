import { db, wallpaperUrl } from "./supabase";
import { dbError } from "./apiError";
import { fixTotal, isUuid, planAfter, planBefore, seedStart, ttlCache, type Step } from "./paging";
import { searchFilter } from "./search";
import { HIDDEN_MUSEUMS, ORIENTATIONS, type DeviceType, type FitMode, type Orientation } from "./devices";

export interface Wallpaper {
  id: string;
  artwork_id: string;
  device_type: DeviceType;
  fit_mode: FitMode;
  width: number;
  height: number;
  storage_path: string;
  file_size: number | null;
  format: string;
  url: string;
}

export interface Artwork {
  id: string;
  museum: string;
  external_id: string;
  title: string;
  artist: string;
  year: string | null;
  original_url: string;
  thumbnail_url: string | null;
  width: number | null;
  height: number | null;
  license: string;
  credit_line: string | null;
  source_url: string;
  wallpapers: Wallpaper[];
}

const WP = "id,artwork_id,device_type,fit_mode,width,height,storage_path,file_size,format";
const COLS = "id,museum,external_id,title,artist,year,original_url,thumbnail_url,width,height,license,credit_line,source_url";

type Raw = Omit<Artwork, "wallpapers"> & { wallpapers: Omit<Wallpaper, "url">[] };
const hydrate = (r: Raw): Artwork => ({
  ...r,
  wallpapers: r.wallpapers.map((w) => ({ ...w, url: wallpaperUrl(w.storage_path) })),
});

export const PAGE_SIZE = 100; // 4열 × 25행

/** mulberry32 — tiny seeded PRNG so a shuffle seed always yields the same order. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Searches are only counted this far; beyond it the gallery says "1,000점 이상". Also PostgREST's default row limit. */
const SEARCH_COUNT_CAP = 1000;
/** Up to this many matches, reading and sorting all of them beats walking 200,000 rows in id order. */
const FEW_MATCHES = 5000;

interface Count { total: number | null; capped: boolean; few: boolean }
const counts = ttlCache<Count>(10 * 60 * 1000);

/**
 * All public-domain artworks in the DB (wallpapers may or may not be pre-generated). Never calls the museum APIs.
 * Paging is keyset-based: `after` = last id of the previous page, `before` = first id of the next page. `page` is
 * only the displayed number. A shuffle seed picks the start point of a wrapped id order (no counting needed).
 */
export async function listArtworks(
  opts: { q?: string; museum?: string; orientation?: Orientation; page?: number; shuffle?: number; after?: string; before?: string } = {},
) {
  const search = opts.q?.trim() ? searchFilter(opts.q) : undefined;
  const seed = opts.shuffle && Number.isFinite(opts.shuffle) ? Math.floor(opts.shuffle) : 0;
  let after = isUuid(opts.after) ? opts.after.toLowerCase() : null;
  let before = !after && isUuid(opts.before) ? opts.before.toLowerCase() : null;
  let page = after || before ? Math.max(1, Math.floor(opts.page ?? 1)) : 1; // no cursor => first page
  let start = seed ? seedStart(rng(seed)) : null;
  // Only symbols were typed: nothing can match.
  if (search === null) return { artworks: [], total: 0, capped: false, page: 1, hasMore: false, firstId: null, lastId: null };

  const base = (columns: string, count?: "exact" | "planned" | "estimated") => {
    let query = db()
      .from("artworks")
      .select(columns, count ? { count, head: true } : undefined)
      .eq("is_public_domain", true)
      .not("museum", "in", `(${HIDDEN_MUSEUMS.join(",")})`);
    if (opts.museum) query = query.eq("museum", opts.museum);
    const o = ORIENTATIONS.find((x) => x.type === opts.orientation);
    if (o) query = query.gte("aspect_ratio", o.min).lte("aspect_ratio", o.max);
    if (search) query = query.or(search);
    return query;
  };

  // Random-looking but stable order: ids are random v4 UUIDs, so museums and artists come out mixed.
  // Rows are fetched without a count (#16), one more than shown to know whether another page follows.
  const read = async (steps: Step[], few: boolean) => {
    let rows: Raw[] = [];
    for (const s of steps) {
      const need = PAGE_SIZE + 1 - rows.length;
      if (need <= 0) break;
      let query = base(`${COLS}, wallpapers(${WP})`);
      if (s.gt) query = query.gt("id", s.gt);
      if (s.gte) query = query.gte("id", s.gte);
      if (s.lt) query = query.lt("id", s.lt);
      // For a rare word, "order by id limit 100" makes Postgres walk the whole table in id order looking for
      // matches. focal_point_x has no index and is the same on every row, so putting it first keeps the order
      // but makes Postgres collect the matches from the search index instead (#24).
      if (few) query = query.order("focal_point_x");
      const res = await query.order("id", { ascending: s.asc }).limit(need);
      if (res.error) throw dbError(res.error);
      rows = rows.concat((res.data ?? []) as unknown as Raw[]);
    }
    return rows;
  };

  const countSearch = async (): Promise<Count | null> => {
    const ids = await base("id").limit(SEARCH_COUNT_CAP);
    if (ids.error) return null;
    if (ids.data.length < SEARCH_COUNT_CAP) return { total: ids.data.length, capped: false, few: true };
    const beyond = await base("id").range(FEW_MATCHES, FEW_MATCHES); // is there a 5,001st match?
    return { total: SEARCH_COUNT_CAP, capped: true, few: !beyond.error && beyond.data.length === 0 };
  };
  // The exact row count is the expensive part. If the DB hits its statement timeout (e.g. while bulk
  // ingests are writing), fall back to the planner's estimate instead of failing the whole page.
  const countAll = async (): Promise<Count | null> => {
    for (const c of ["exact", "planned", "estimated"] as const) {
      const res = await base("id", c);
      if (!res.error && res.count != null) return { total: res.count, capped: false, few: false };
    }
    return null;
  };
  const count = async (): Promise<Count> => {
    const key = JSON.stringify([search, opts.museum, opts.orientation]);
    let c = counts.get(key) ?? null;
    if (!c && (c = await (search ? countSearch() : countAll()))) counts.set(key, c);
    return c ?? { total: null, capped: false, few: false };
  };

  let rows: Raw[];
  let c: Count;
  if (search) {
    c = await count(); // first, because it decides the fastest way to read the rows
    if (c.total != null && !c.capped && c.total <= PAGE_SIZE) {
      // Everything fits on one page: read it in one go (no start point, no second search) and shuffle inside the page.
      after = before = start = null;
      page = 1;
    }
    const steps = before ? planBefore(start, before) : planAfter(start, after);
    rows = c.total === 0 ? [] : await read(steps, c.few);
  } else {
    const steps = before ? planBefore(start, before) : planAfter(start, after);
    [rows, c] = await Promise.all([read(steps, false), count()]);
  }
  const hasMore = !!before || rows.length > PAGE_SIZE;
  rows = rows.slice(0, PAGE_SIZE);
  if (before) rows.reverse();
  // Cursors come from the id order, before the per-page shuffle.
  const firstId = rows[0]?.id ?? null;
  const lastId = rows.at(-1)?.id ?? null;

  if (seed) {
    const rand = rng(seed + page);
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
  }
  const total = fixTotal(c.total, (page - 1) * PAGE_SIZE, rows.length, hasMore);
  return { artworks: rows.map(hydrate), total, capped: c.capped && hasMore, page, hasMore, firstId, lastId };
}

export async function getArtwork(id: string): Promise<Artwork | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await db()
    .from("artworks")
    .select(`${COLS}, wallpapers(${WP})`)
    .eq("id", id)
    .eq("is_public_domain", true)
    .maybeSingle();
  if (error) throw dbError(error);
  return data && !HIDDEN_MUSEUMS.includes(data.museum) ? hydrate(data as unknown as Raw) : null;
}

export async function getWallpaper(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await db()
    .from("wallpapers")
    .select(`${WP}, artworks!inner(title, artist, is_public_domain)`)
    .eq("id", id)
    .eq("artworks.is_public_domain", true)
    .maybeSingle();
  if (error) throw dbError(error);
  if (!data) return null;
  const w = data as unknown as Omit<Wallpaper, "url"> & { artworks: { title: string; artist: string } };
  return { ...w, url: wallpaperUrl(w.storage_path) };
}

/** Preferred card image: laptop/desktop fill → any fill → anything. */
export function coverOf(a: Artwork): Wallpaper | undefined {
  const order = (w: Wallpaper) =>
    (w.fit_mode === "fill" ? 0 : 10) + { laptop: 0, desktop: 1, mobile: 2, mobile_qhd: 3 }[w.device_type];
  return [...a.wallpapers].sort((x, y) => order(x) - order(y))[0];
}
