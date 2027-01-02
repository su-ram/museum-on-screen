import { NextResponse } from "next/server";
import { getArtwork } from "@/lib/queries";
import { fetchLimited, guardStream, limitsFor, MuseumFetchError } from "@/lib/museumFetch";

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);

/** Streams the original museum image as an attachment (public-domain / CC0 works only). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await getArtwork((await params).id);
  if (!a) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const limits = limitsFor(a.museum);
  let h;
  try {
    h = await fetchLimited(a.original_url, { headers: { "User-Agent": "museum-on-screen/0.1" } }, limits);
  } catch (e) {
    if (e instanceof MuseumFetchError) return NextResponse.json({ error: e.message }, { status: e.kind === "timeout" ? 504 : 502 });
    throw e;
  }
  const upstream = h.res;
  // Some museums (e.g. AIC) refuse server-side requests; let the visitor's browser fetch it directly instead.
  if (upstream.status === 403) { h.cancel(); return NextResponse.redirect(a.original_url, 302); }
  if (!upstream.ok || !upstream.body) {
    h.cancel();
    return NextResponse.json({ error: "미술관 서버에서 파일을 가져오지 못했어요. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
  if (Number(upstream.headers.get("content-length") ?? 0) > limits.maxBytes) {
    h.cancel();
    return NextResponse.json({ error: "원본 파일이 너무 커서 받을 수 없어요. 미술관 페이지에서 직접 내려받아 주세요." }, { status: 413 });
  }
  const type = upstream.headers.get("content-type") ?? "image/jpeg";
  const ext = type.includes("png") ? "png" : type.includes("tiff") ? "tif" : "jpg";
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Content-Disposition": `attachment; filename="museum-on-screen_${slug(a.title) || "artwork"}_original.${ext}"`,
    "Cache-Control": "public, max-age=3600",
  };
  const len = upstream.headers.get("content-length");
  if (len) headers["Content-Length"] = len;
  return new Response(guardStream(upstream.body, h), { headers });
}
