import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/apiError";
import { listParams } from "@/lib/listParams";
import { listArtworks } from "@/lib/queries";

export async function GET(req: Request) {
  try {
    return NextResponse.json(await listArtworks(listParams(new URL(req.url).searchParams)));
  } catch (e) {
    return errorResponse(e);
  }
}
