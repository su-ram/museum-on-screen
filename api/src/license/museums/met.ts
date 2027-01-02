import { getJson, confirm, rateGate } from "../common.js";
import type { Checker } from "../types.js";

/** One request per artwork. The Met says up to 80 a second is fine; we stay under 20. */
export const met: Checker = async (artworks) => {
  const gate = rateGate(18);
  return confirm(artworks, new Set(), async (a) => {
    const o = await getJson<{ isPublicDomain?: boolean; primaryImage?: string }>(
      `https://collectionapi.metmuseum.org/public/collection/v1/objects/${encodeURIComponent(a.external_id)}`, { retries: 3, throttle: gate });
    if (!o.isPublicDomain) return { status: "closed", value: "isPublicDomain=false" };
    return o.primaryImage ? { status: "open" } : { status: "closed", value: "no image" };
  }, 4);
};
