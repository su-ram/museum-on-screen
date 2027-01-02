import { db, wallpaperUrl } from "./supabase";
import { fixTotal, isUuid, planAfter, planBefore, seedStart, ttlCache, type Step } from "./paging";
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

export const SEARCH_COUNT_CAP = 1000;
const COUNT_TTL_MS = 10 * 60 * 1000;
const countCache = ttlCache<{ total: number; capped: boolean }>(COUNT_TTL_MS);

/**
 * All public-domain artworks in the DB (wallpapers may or may not be pre-generated). Never calls the museum APIs.
 * Paging is keyset-based: `after` = last id of the previous page, `before` = first id of the next page. `page` is
 * only the displayed number. A shuffle seed picks the start point of a wrapped id order (no counting needed).
 */
export async function listArtworks(
  opts: { q?: string; museum?: string; orientation?: Orientation; page?: number; shuffle?: number; after?: string; before?: string } = {},
) {
  const q = opts.q?.trim().replace(/[,()%*\\]/g, " ");
  const seed = opts.shuffle && Number.isFinite(opts.shuffle) ? Math.floor(opts.shuffle) : 0;
  const after = isUuid(opts.after) ? opts.after.toLowerCase() : null;
  const before = !after && isUuid(opts.before) ? opts.before.toLowerCase() : null;
  const page = after || before ? Math.max(1, opts.page ?? 1) : 1; // no cursor => first page
  const start = seed ? seedStart(rng(seed)) : null;

  const base = (select: string, count?: "exact") => {
    let query = db()
      .from("artworks")
      .select(select, count ? { count, head: true } : undefined)
      .eq("is_public_domain", true)
      .not("museum", "in", `(${HIDDEN_MUSEUMS.join(",")})`);
    if (opts.museum) query = query.eq("museum", opts.museum);
    const o = ORIENTATIONS.find((x) => x.type === opts.orientation);
    if (o) query = query.gte("aspect_ratio", o.min).lte("aspect_ratio", o.max);
    if (q) query = query.or(`title.ilike.%${q}%,artist.ilike.%${q}%`);
    return query;
  };

  // Stable, random-looking order: ids are random v4 UUIDs. Rows are fetched without a count (#16).
  const run = async (steps: Step[]) => {
    let rows: Raw[] = [];
    for (const s of steps) {
      const need = PAGE_SIZE - rows.length;
      if (need <= 0) break;
      let query = base(`${COLS}, wallpapers(${WP})`);
      if (s.gt) query = query.gt("id", s.gt);
      if (s.gte) query = query.gte("id", s.gte);
      if (s.lt) query = query.lt("id", s.lt);
      const res = await query.order("id", { ascending: s.asc }).limit(need);
      if (res.error) throw new Error(res.error.message);
      rows = rows.concat((res.data ?? []) as unknown as Raw[]);
    }
    return rows;
  };

  // Counts are remembered for 10 minutes per filter. Search results are only counted up to 1,000.
  const count = async (): Promise<{ total: number; capped: boolean } | null> => {
    const key = JSON.stringify([q ?? "", opts.museum ?? "", opts.orientation ?? ""]);
    const hit = countCache.get(key);
    if (hit) return hit;
    let val: { total: number; capped: boolean } | null = null;
    if (q) {
      const res = await base("id").limit(SEARCH_COUNT_CAP + 1);
      if (!res.error) {
        const n = (res.data ?? []).length;
        val = { total: Math.min(n, SEARCH_COUNT_CAP), capped: n > SEARCH_COUNT_CAP };
      }
    } else {
      // If the DB hits its statement timeout, fall back to the planner's estimate instead of failing the page.
      for (const c of ["exact", "planned", "estimated"] as const) {
        const res = await base("id", c as "exact");
        if (!res.error && res.count != null) { val = { total: res.count, capped: false }; break; }
      }
    }
    if (val) countCache.set(key, val);
    return val;
  };

  const steps = before ? planBefore(start, before) : planAfter(start, after);
  const [fetched, c] = await Promise.all([run(steps), count()]);
  const rows = before ? fetched.reverse() : fetched;

  const from = (page - 1) * PAGE_SIZE;
  const total = c ? (c.capped ? Math.max(c.total, from + rows.length) : fixTotal(c.total, from, rows.length, PAGE_SIZE)) : fixTotal(null, from, rows.length, PAGE_SIZE);
  const capped = !!c?.capped;
  const firstId = rows[0]?.id ?? null; // cursors come from the id order, before the per-page shuffle
  const lastId = rows[rows.length - 1]?.id ?? null;

  if (seed) {
    const rand = rng(seed + page);
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
  }
  return {
    artworks: rows.map(hydrate),
    total,
    capped,
    page,
    firstId,
    lastId,
  };
}

export async function getArtwork(id: string): Promise<Artwork | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await db()
    .from("artworks")
    .select(`${COLS}, wallpapers(${WP})`)
    .eq("id", id)
    .eq("is_public_domain", true)
    .maybeSingle();
  if (error) throw new Error(error.message);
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
  if (error) throw new Error(error.message);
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
