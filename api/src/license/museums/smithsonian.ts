import { getJson, arr, confirm, requireKey } from "../common.js";
import type { Checker, Verdict } from "../types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const BASE = "https://api.si.edu/openaccess/api/v1.0";
export const SI_UNITS = ["SAAM", "NPG", "FSG", "HMSG", "NMAfA"];
/** The key allows 1,000 requests an hour; stay a little under, and never spend the last part on the list. */
const BUDGET = 950;
const LIST_BUDGET = 700;

const isOpen = (content: any) =>
  arr(content?.descriptiveNonRepeating?.online_media?.media).some((m: any) => m.type === "Images" && m.usage?.access === "CC0");

export const smithsonian: Checker = async (artworks, ctx) => {
  const key = requireKey(ctx, "SMITHSONIAN_API_KEY");
  let used = 0;
  const open = new Set<string>();
  try {
    for (const unit of SI_UNITS) {
      const q = `unit_code:${unit} AND online_media_type:"Images" AND media_usage:"CC0"`;
      for (let start = 0; ; start += 100) {
        if (used >= LIST_BUDGET) throw new Error("budget");
        used++;
        const res = await getJson<any>(`${BASE}/search?${new URLSearchParams({ q, start: String(start), rows: "100", api_key: key })}`, { retries: 2 });
        const rows: any[] = res.response?.rows ?? [];
        for (const r of rows) if (isOpen(r.content)) open.add(String(r.id));
        if (rows.length < 100) break;
      }
    }
  } catch { /* whatever the list missed is asked about one by one */ }
  return confirm(artworks, open, async (a): Promise<Verdict> => {
    if (used >= BUDGET) return { status: "failed", value: "시간당 요청 한도" };
    used++;
    const res = await getJson<any>(`${BASE}/content/${encodeURIComponent(a.external_id)}?${new URLSearchParams({ api_key: key })}`, { retries: 2 });
    const row = res.response;
    if (!row?.content && row?.id == null) return { status: "missing" };
    return isOpen(row.content) ? { status: "open" } : { status: "closed", value: "no CC0 image" };
  }, 3);
};
