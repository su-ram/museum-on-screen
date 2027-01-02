import { getJson, confirm, rateGate } from "../common.js";
import type { Checker } from "../types.js";

/** One request per artwork, kept under the 20 a second the Met asks for. */
export const met: Checker = async (artworks) => {
  const gate = rateGate(18);
  return confirm(artworks, new Set(), async (a) => {
    const o = await getJson<{ isPublicDomain?: boolean; primaryImage?: string }>(
      `https://collectionapi.metmuseum.org/public/collection/v1/objects/${encodeURIComponent(a.external_id)}`, { retries: 3, throttle: gate });
    if (!o.isPublicDomain) return { status: "closed", value: "isPublicDomain=false" };
    return o.primaryImage ? { status: "open" } : { status: "closed", value: "no image" };
  }, 4);
};
