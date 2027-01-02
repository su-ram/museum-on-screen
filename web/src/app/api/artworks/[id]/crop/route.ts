import { NextResponse } from "next/server";
import { parseCropParams } from "@/lib/crop";
import { getArtwork } from "@/lib/queries";
import { RenderError, renderCrop } from "@/lib/render";

export const runtime = "nodejs";
export const maxDuration = 60;

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);

/**
 * A part of the original chosen by the visitor, as fractions of the picture.
 *   GET /api/artworks/:id/crop?device=desktop&x=0.1&y=0.2&w=0.5&h=0.4   (no device = original pixels)
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const url = new URL(req.url);
  const parsed = parseCropParams(url.searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const a = await getArtwork((await params).id);
  if (!a) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const body = await renderCrop(a.original_url, parsed.box, parsed.device, a.museum);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Disposition": `attachment; filename="museum-on-screen_${slug(a.title) || "artwork"}_${parsed.device ?? "original"}_crop.jpg"`,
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
