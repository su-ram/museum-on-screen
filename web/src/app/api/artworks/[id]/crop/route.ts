import { NextResponse } from "next/server";
import { parseRect } from "@/lib/crop";
import { DEVICES, type DeviceType } from "@/lib/devices";
import { getArtwork } from "@/lib/queries";
import { RenderError, renderCrop } from "@/lib/render";

export const runtime = "nodejs";
export const maxDuration = 60;

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);

/**
 * The part of the original the visitor chose by dragging (#107), made on request (nothing is stored).
 * x, y, w and h are fractions (0 to 1) of the picture. With a device the result has that screen's size,
 * without one it keeps the original's pixels.
 *   GET /api/artworks/:id/crop?device=desktop&x=0.1&y=0.2&w=0.5&h=0.4
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const query = new URL(req.url).searchParams;
  const rect = parseRect(query);
  const device = query.get("device") as DeviceType | null;
  if (!rect || (device !== null && !DEVICES.some((d) => d.type === device))) {
    return NextResponse.json({ error: "자를 부분이나 기기가 올바르지 않아요." }, { status: 400 });
  }
  const a = await getArtwork((await params).id);
  if (!a) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const body = await renderCrop(a.original_url, rect, device, a.museum);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Disposition": `attachment; filename="museum-on-screen_${slug(a.title) || "artwork"}_${device ?? "original"}_crop.jpg"`,
        "Content-Length": String(body.length),
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (e) {
    if (e instanceof RenderError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "고른 부분을 자르지 못했어요." }, { status: 500 });
  }
}
