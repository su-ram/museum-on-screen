import { db } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** Ready to serve? 200 when the database answers within 3 seconds, otherwise 503. Used by the deploy check in fly.toml. */
export async function GET() {
  let ok = false;
  try {
    const { error } = await db().from("artworks").select("id").limit(1).abortSignal(AbortSignal.timeout(3000));
    ok = !error;
    if (error) console.error("health check:", error.message);
  } catch (e) {
    console.error("health check:", e);
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
