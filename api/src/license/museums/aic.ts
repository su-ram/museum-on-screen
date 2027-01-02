import { getJson, rateGate, statusOf, errorKind, currentGuard } from "../common.js";
import type { Checker, Verdict } from "../types.js";

/** Art Institute of Chicago: up to 100 ids per request, one request a second. Only runs with `--museum aic`. */
export const aic: Checker = async (artworks) => {
  const gate = rateGate(1);
  const guard = currentGuard();
  const out = new Map<string, Verdict>();
  for (let i = 0; i < artworks.length; i += 100) {
    const batch = artworks.slice(i, i + 100);
    try {
      const res = await guard.run(() => getJson<{ data?: { id: number; is_public_domain?: boolean; image_id?: string | null }[] }>(
        `https://api.artic.edu/api/v1/artworks?ids=${batch.map((a) => encodeURIComponent(a.external_id)).join(",")}&limit=100&fields=id,is_public_domain,image_id`,
        { retries: 3, throttle: gate }));
      const byId = new Map((res.data ?? []).map((d) => [String(d.id), d]));
      for (const a of batch) {
        const d = byId.get(a.external_id);
        out.set(a.external_id, !d ? { status: "missing" } : !d.is_public_domain ? { status: "closed", value: "is_public_domain=false" }
          : d.image_id ? { status: "open" } : { status: "closed", value: "no image" });
      }
    } catch (e) {
      const v: Verdict = statusOf(e) === 404 ? { status: "missing" } : { status: "failed", value: errorKind(e) };
      for (const a of batch) out.set(a.external_id, v);
    }
  }
  return out;
};
