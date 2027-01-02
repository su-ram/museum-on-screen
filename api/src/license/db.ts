import { createClient } from "@supabase/supabase-js";
import ws from "ws";
import type { CheckArtwork } from "./types.js";

const COLUMNS = "id,museum,external_id,title,artist,license,source_url";
const PAGE = 1000;

/**
 * Every artwork, read with the public (anon) key only, paged by `id` (`gt`, never offset).
 * `museums` narrows it; without it everything but the skipped museums is read.
 */
export async function readArtworks(env: Record<string, string | undefined>, museums: string[], skip: string[], retryDelayMs = 2000): Promise<CheckArtwork[]> {
  const url = env.SUPABASE_URL, key = env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY are required");
  const db = createClient(url, key, { auth: { persistSession: false }, realtime: { transport: ws as unknown as typeof WebSocket } });
  const out: CheckArtwork[] = [];
  let last: string | null = null;
  for (;;) {
    let rows: CheckArtwork[] | null = null;
    for (let attempt = 0; attempt < 4 && !rows; attempt++) {
      let q = db.from("artworks").select(COLUMNS).order("id", { ascending: true }).limit(PAGE);
      if (last) q = q.gt("id", last);
      if (museums.length) q = q.in("museum", museums);
      else if (skip.length) q = q.not("museum", "in", `(${skip.join(",")})`);
      const { data, error } = await q;
      if (!error) rows = data as CheckArtwork[];
      else if (attempt < 3) await new Promise((r) => setTimeout(r, retryDelayMs * 2 ** attempt));
    }
    if (!rows) throw new Error("could not read artworks from the database");
    out.push(...rows);
    if (rows.length < PAGE) return out;
    last = rows[rows.length - 1]!.id;
  }
}
