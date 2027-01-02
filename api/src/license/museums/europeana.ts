import { EU_PROVIDERS } from "../../museums/europeana.js";
import { getJson, arr, confirm, requireKey } from "../common.js";
import type { Checker, Verdict } from "../types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const BASE = "https://api.europeana.eu/record/v2";
const PD = /publicdomain\/(mark|zero)/;

/** edmRights comes as a string, a list, or a `{ def: [...] }` language map. */
const rightsOf = (x: any): string | undefined => {
  if (x == null) return undefined;
  if (typeof x === "string") return x;
  if (Array.isArray(x)) return rightsOf(x[0]);
  return rightsOf(x.def ?? Object.values(x)[0]);
};

/** Rights of the image: its own web resource's, else the record's. */
export function recordRights(object: any): string | undefined {
  const aggs = arr(object?.aggregations);
  for (const ag of aggs) {
    const shown = ag.edmIsShownBy as string | undefined;
    const wr = arr(ag.webResources ?? object?.webResources).find((w: any) => w.about === shown);
    const own = rightsOf(wr?.webResourceEdmRights);
    if (own) return own;
  }
  for (const ag of aggs) { const r = rightsOf(ag.edmRights); if (r) return r; }
  return undefined;
}

export const europeana: Checker = async (artworks, ctx) => {
  const key = requireKey(ctx, "EUROPEANA_API_KEY");
  const open = new Set<string>();
  try {
    for (const provider of EU_PROVIDERS) {
      let cursor = "*";
      while (cursor) {
        const params = new URLSearchParams({ wskey: key, query: "*", rows: "100", cursor, profile: "minimal" });
        params.append("qf", "RIGHTS:*publicdomain*");
        params.append("qf", `DATA_PROVIDER:"${provider}"`);
        const res = await getJson<any>(`${BASE}/search.json?${params}`, { retries: 2 });
        const items: any[] = res.items ?? [];
        for (const it of items) open.add(String(it.id).replace(/^\//, ""));
        cursor = items.length ? (res.nextCursor ?? "") : "";
      }
    }
  } catch { /* the rest is asked about one by one */ }
  return confirm(artworks, open, async (a): Promise<Verdict> => {
    const path = a.external_id.split("/").map(encodeURIComponent).join("/");
    const res = await getJson<any>(`${BASE}/${path}.json?${new URLSearchParams({ wskey: key })}`, { retries: 2 });
    if (!res.object) return { status: "missing" };
    const rights = recordRights(res.object);
    return rights && PD.test(rights) ? { status: "open" } : { status: "closed", value: rights ?? "no rights statement" };
  }, 3);
};
