import { NextResponse } from "next/server";
import { parseCropQuery } from "@/lib/crop";
import { getArtwork } from "@/lib/queries";
import { RenderError, renderCrop } from "@/lib/render";

export const runtime = "nodejs";
export const maxDuration = 60;

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);

/**
 * The part of the original the visitor dragged out.
 *   GET /api/artworks/:id/crop?device=desktop&x=0.1&y=0.2&w=0.5&h=0.4   (x, y, w, h: fractions of the picture)
 * Without `device` the part is saved at the original's own pixels.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const q = parseCropQuery(new URL(req.url).searchParams);
  if (!q.ok) return NextResponse.json({ error: q.error }, { status: 400 });
  const a = await getArtwork((await params).id);
  if (!a) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const body = await renderCrop(a.original_url, q.box, q.device, a.museum);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Disposition": `attachment; filename="museum-on-screen_${slug(a.title) || "artwork"}_${q.device ?? "original"}_crop.jpg"`,
        "Content-Length": String(body.length),
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (e) {
    if (e instanceof RenderError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "잘라낸 그림을 만들지 못했어요." }, { status: 500 });
  }
}
