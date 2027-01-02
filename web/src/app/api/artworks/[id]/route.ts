import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/apiError";
import { getArtwork } from "@/lib/queries";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const a = await getArtwork((await params).id);
    if (!a) throw new ApiError("not_found", "작품을 찾지 못했어요.");
    return NextResponse.json(a);
  } catch (e) {
    return errorResponse(e);
  }
}
