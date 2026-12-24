import { getJson } from "../http.js";
import type { Artwork, MuseumClient, SearchOptions } from "../types.js";

/**
 * Europeana (EU aggregator) Search API: https://api.europeana.eu/record/v2/search.json
 * Needs a personal key in EUROPEANA_API_KEY (api/.env), sent as `wskey`.
 * Curated art museums only (Rijksmuseum and SMK are ingested directly); public-domain mark / CC0 items only.
 * Finnish National Gallery (401) and Mauritshuis (403) originals can't be fetched, so they are left out.
 */
const BASE = "https://api.europeana.eu/record/v2/search.json";
export const EU_PROVIDERS = ["Nationalmuseum Sweden", "Slovak national gallery"];
/** Only image hosts that actually serve the file; Nationalmuseum's legacy eMuseumPlus links now return HTML. */
export const EU_IMAGE_HOSTS = ["nationalmuseumse.iiifhosting.com", "www.webumenia.sk"];
/** Filters shared by search and bulk ingest (`qf` params). */
export const EU_FILTERS = ["TYPE:IMAGE", "RIGHTS:*publicdomain*", "MIME_TYPE:image/jpeg", "IMAGE_SIZE:large OR IMAGE_SIZE:extra_large"];

/* eslint-disable @typescript-eslint/no-explicit-any */
const arr = (x: any): any[] => (x == null ? [] : Array.isArray(x) ? x : [x]);

export function europeanaKey(): string {
  const key = process.env.EUROPEANA_API_KEY;
  if (!key) throw new Error("EUROPEANA_API_KEY is not set (add it to api/.env)");
  return key;
}

/** Maps one search-API item to an Artwork; null when it fails the rights / image-host gate. */
export function europeanaArtwork(it: any, fallbackMuseum = "Europeana"): Artwork | null {
  const image = arr(it.edmIsShownBy)[0] as string | undefined;
  const title = arr(it.title)[0] as string | undefined;
  const rights = arr(it.rights)[0] as string | undefined;
  if (!image || !title || !/publicdomain\/(mark|zero)/.test(rights ?? "")) return null;
  let host: string;
  try { host = new URL(image).host; } catch { return null; }
  if (!EU_IMAGE_HOSTS.includes(host)) return null;
  const sourceId = String(it.id).replace(/^\//, "");
  const preview = arr(it.edmPreview)[0] as string | undefined;
  return {
    id: `europeana:${sourceId}`, source: "europeana", sourceId, title,
    artist: arr(it.dcCreator).find((c: string) => !/^https?:/.test(c))?.replace(/\s*\(.*$/, "").trim() || "Unknown",
    originalImageUrl: image.replace(/^http:/, "https:"), thumbnailUrl: preview ? `${preview}&size=w400` : undefined,
    year: arr(it.year)[0] || undefined, isPublicDomain: true, sourceMuseum: arr(it.dataProvider)[0] ?? fallbackMuseum,
    license: rights!.includes("zero") ? "CC0" : "Public Domain",
    sourceUrl: `https://www.europeana.eu/item/${sourceId}`,
  };
}

export const europeana: MuseumClient = {
  source: "europeana",
  async search({ query, page = 1, limit = 20 }: SearchOptions) {
    const rows = Math.min(limit, 50);
    const params = new URLSearchParams({
      wskey: europeanaKey(), query, rows: String(rows), start: String((page - 1) * rows + 1), profile: "standard", media: "true",
    });
    for (const qf of [...EU_FILTERS, EU_PROVIDERS.map((p) => `DATA_PROVIDER:"${p}"`).join(" OR ")]) params.append("qf", qf);
    const res = await getJson<{ items?: any[] }>(`${BASE}?${params}`);
    return (res.items ?? []).map((it) => europeanaArtwork(it)).filter((a): a is Artwork => !!a);
  },
};
