import { MuseumError, type Checker, type Verdict } from "../types.js";
import { getJson, confirm } from "../common.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const BASE = "https://api.smk.dk/api/v1/art/search/";
const judge = (it: any): Verdict =>
  !it.public_domain ? { status: "closed", value: "public_domain=false" } : it.image_iiif_id ? { status: "open" } : { status: "closed", value: "no image" };

/** The server often refuses connections: if the first request fails three times, the whole museum is `failed` and we move on. */
export const smk: Checker = async (artworks) => {
  const filters = encodeURIComponent("[public_domain:true],[has_image:true]");
  const open = new Set<string>();
  for (let offset = 0; ; offset += 100) {
    let items: any[];
    try {
      items = (await getJson<{ items?: any[] }>(`${BASE}?keys=*&filters=${filters}&offset=${offset}&rows=100`, { retries: 2 })).items ?? [];
    } catch (e) {
      if (offset === 0) throw new MuseumError("서버에 연결되지 않음");
      break; // a later page failing only means the rest are asked about one by one
    }
    for (const it of items) if (judge(it).status === "open") open.add(String(it.object_number));
    if (items.length < 100) break;
  }
  return confirm(artworks, open, async (a) => {
    const res = await getJson<{ items?: any[] }>(`${BASE}?keys=*&filters=${encodeURIComponent(`[object_number:${a.external_id}]`)}&offset=0&rows=1`, { retries: 2 });
    const it = res.items?.[0];
    return it ? judge(it) : { status: "missing" };
  }, 3);
};
