import { mapLimit } from "../../http.js";
import { getJson, arr, confirm, currentGuard } from "../common.js";
import type { Checker, Verdict } from "../types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const LD = { Accept: "application/ld+json" };
const PD = /publicdomain\/(mark|zero)/;

/** Object number and image license from one Linked Art record (see `rijksArtwork` in ingest-all.ts). */
export function rijksRights(o: any): { objNum?: string; verdict: Verdict } {
  const objNum = arr(o.identified_by).find((i: any) => i.type === "Identifier" && arr(i.classified_as).some((c: any) => arr(c.notation).some((n: any) => n["@value"] === "object number")))?.content as string | undefined;
  let imaged = false, value: string | undefined, open = false;
  for (const s of arr(o.subject_of)) for (const d of arr(s.digitally_carried_by)) {
    if (!String(arr(d.access_point)[0]?.id ?? "").startsWith("https://iiif.micr.io/")) continue;
    imaged = true;
    const urls = arr(d.referred_to_by).map((r: any) => r.content).filter((c: any) => typeof c === "string");
    if (urls.some((u: string) => PD.test(u))) open = true;
    value ??= urls[0];
  }
  const verdict: Verdict = open ? { status: "open" } : { status: "closed", value: imaged ? (value ?? "no rights statement") : "no image" };
  return { objNum, verdict };
}

const CONCURRENCY = 5;

export const rijks: Checker = async (artworks) => {
  const found = new Map<string, Verdict>();
  const guard = currentGuard();
  const fetchObject = (id: string) => getJson<any>(id, { retries: 2, headers: LD });
  try {
    let url: string | undefined = "https://data.rijksmuseum.nl/search/collection?imageAvailable=true&type=painting";
    while (url) {
      const page: any = await getJson<any>(url, { retries: 3 });
      const ids: string[] = arr(page.orderedItems).map((i: any) => i.id);
      const objs = await mapLimit(ids, CONCURRENCY, (id) => guard.run(() => fetchObject(id)).catch(() => null));
      for (const o of objs) {
        if (!o) continue;
        const { objNum, verdict } = rijksRights(o);
        if (objNum) found.set(objNum, verdict);
      }
      url = ids.length ? page.next?.id : undefined;
    }
  } catch { /* the rest is asked about by object number */ }
  const open = new Set([...found].filter(([, v]) => v.status === "open").map(([k]) => k));
  return confirm(artworks, open, async (a): Promise<Verdict> => {
    const known = found.get(a.external_id);
    if (known) return known;
    const page = await getJson<any>(`https://data.rijksmuseum.nl/search/collection?objectNumber=${encodeURIComponent(a.external_id)}`, { retries: 2 });
    const ids: string[] = arr(page.orderedItems).map((i: any) => i.id);
    if (!ids.length) return { status: "missing" };
    for (const id of ids) {
      const { objNum, verdict } = rijksRights(await fetchObject(id));
      if (objNum === a.external_id) return verdict;
    }
    return { status: "missing" };
  }, CONCURRENCY);
};
