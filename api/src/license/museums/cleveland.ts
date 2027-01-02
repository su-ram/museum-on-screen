import { getJson, confirm } from "../common.js";
import type { Checker, Verdict } from "../types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const BASE = "https://openaccess-api.clevelandart.org/api/artworks";
const FIELDS = "id,share_license_status,images";

function judge(d: any): Verdict {
  const license = d?.share_license_status;
  if (license !== "CC0") return { status: "closed", value: String(license ?? "none") };
  const hasImage = Object.keys(d.images ?? {}).length > 0;
  return hasImage ? { status: "open" } : { status: "closed", value: "CC0, no image" };
}

export const cleveland: Checker = async (artworks) => {
  const open = new Set<string>();
  try {
    for (let skip = 0; ; skip += 1000) {
      const res = await getJson<{ data?: any[] }>(`${BASE}/?cc0=1&has_image=1&limit=1000&skip=${skip}&fields=${FIELDS}`, { retries: 3 });
      const data = res.data ?? [];
      for (const d of data) if (judge(d).status === "open") open.add(String(d.id));
      if (data.length < 1000) break;
    }
  } catch { /* a broken list only means every artwork is asked about one by one */ }
  return confirm(artworks, open, async (a) => {
    const res = await getJson<{ data?: any }>(`${BASE}/${encodeURIComponent(a.external_id)}?fields=${FIELDS}`, { retries: 3 });
    return res.data ? judge(res.data) : { status: "missing" };
  }, 5);
};
