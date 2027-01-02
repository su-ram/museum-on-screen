import { HttpError } from "../../http.js";
import { csvRows } from "../csv.js";
import { MuseumError, type Checker, type Verdict } from "../types.js";

const URL_ = "https://raw.githubusercontent.com/NationalGalleryOfArt/opendata/main/data/published_images.csv";

/** Downloads the ~92MB CSV, trying again a couple of times. */
async function download(): Promise<string> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(URL_, { headers: { "User-Agent": "museum-on-screen/0.1" }, signal: AbortSignal.timeout(10 * 60_000) });
      if (res.ok) return await res.text();
      await res.body?.cancel();
      last = new HttpError(`HTTP ${res.status}`, res.status);
    } catch (e) { last = e; }
  }
  throw last;
}

/** The whole file is read, so a missing row really is a missing artwork. */
export const nga: Checker = async (artworks) => {
  const byObject = new Map<string, { open: boolean }>();
  let head: string[] | null = null;
  for (const r of csvRows(await download())) {
    if (!head) { head = r; continue; }
    const col = (n: string) => r[head!.indexOf(n)] ?? "";
    const id = col("depictstmsobjectid");
    const cur = byObject.get(id) ?? { open: false };
    if (col("viewtype") === "primary" && col("openaccess") === "1") cur.open = true;
    byObject.set(id, cur);
  }
  if (!head || !["depictstmsobjectid", "viewtype", "openaccess"].every((n) => head!.includes(n))) throw new MuseumError("자료 모양이 달라짐");
  const out = new Map<string, Verdict>();
  for (const a of artworks) {
    const row = byObject.get(a.external_id);
    out.set(a.external_id, !row ? { status: "missing" } : row.open ? { status: "open" } : { status: "closed", value: "openaccess=0" });
  }
  return out;
};
