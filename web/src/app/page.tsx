import Link from "next/link";
import { Suspense } from "react";
import { ArtworkCard } from "@/components/ArtworkCard";
import { ShuffleButton } from "@/components/ShuffleButton";
import { RetryButton } from "@/components/RetryButton";
import { listArtworks, PAGE_SIZE } from "@/lib/queries";
import { HideTextToggle } from "@/components/HideTextToggle";
import { OrientationFilter } from "@/components/OrientationFilter";
import { isOrientation } from "@/lib/devices";
import { parseSeed, seedFromTime } from "@/lib/paging";
import { GalleryShuffleKeeper } from "@/components/GalleryShuffleKeeper";

export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string; museum?: string; orientation?: string; page?: string; shuffle?: string; after?: string; before?: string }> }) {
  const sp = await searchParams;
  const page = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const firstPage = page === 1;
  // A new seed each time the first page is opened; later pages only continue the seed in the address.
  const seed = parseSeed(sp.shuffle) ?? (firstPage ? seedFromTime(Date.now()) : undefined);
  // The first page starts from the top of the list, so a leftover cursor (e.g. after changing a filter) is ignored.
  const after = firstPage ? undefined : sp.after;
  const before = firstPage ? undefined : sp.before;
  const orientation = isOrientation(sp.orientation) ? sp.orientation : undefined;
  let result: Awaited<ReturnType<typeof listArtworks>> | null = null;
  try {
    result = await listArtworks({ q: sp.q, museum: sp.museum, orientation, page, shuffle: seed, after, before });
  } catch (e) {
    console.error(e);
  }
  const cur = result?.page ?? 1;
  const pages = result ? Math.ceil(result.total / PAGE_SIZE) : 0;
  const href = (p: number, cursor?: { after?: string | null; before?: string | null }) => {
    const n = new URLSearchParams();
    if (sp.q) n.set("q", sp.q);
    if (sp.museum) n.set("museum", sp.museum);
    if (orientation) n.set("orientation", orientation);
    if (seed) n.set("shuffle", String(seed));
    if (p > 1) n.set("page", String(p));
    if (p > 1 && cursor?.after) n.set("after", cursor.after);
    if (p > 1 && cursor?.before) n.set("before", cursor.before);
    return `/?${n.toString()}#gallery`;
  };

  return (
    <>
      <GalleryShuffleKeeper seed={seed} firstPage={firstPage}>
      <section id="gallery" className="mx-auto max-w-[1600px] scroll-mt-20 px-5 pt-5 sm:px-8 sm:pt-6">
        <h1 className="sr-only">Museum on Screen — Bring the museum to your screen. 미술관을 내 화면 속으로.</h1>
        {result && (
          <div className="mb-3 flex items-center justify-between gap-3 text-sm text-muted">
            <div className="flex items-center gap-2">
              <ShuffleButton />
              <OrientationFilter />
              <HideTextToggle />
            </div>
            <span>{result.total.toLocaleString()}점{result.capped ? " 이상" : ""}</span>
          </div>
        )}

        {!result ? (
          <div className="mt-10 py-8 text-muted">
            <p>작품을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</p>
            <RetryButton />
          </div>
        ) : result.artworks.length === 0 ? (
          <p className="mt-10 py-8 text-muted">조건에 맞는 작품이 없어요.</p>
        ) : (
          <div className="grid grid-cols-2 gap-x-3 gap-y-7 md:grid-cols-3 lg:grid-cols-4">
            {result.artworks.map((a) => <ArtworkCard key={a.id} artwork={a} />)}
          </div>
        )}

        {pages > 1 && (
          <nav className="mt-14 flex items-center justify-center gap-3 text-sm font-medium">
            {cur > 1 && result?.firstId && <Link href={href(cur - 1, { before: result.firstId })} className="rounded-none border border-line px-3.5 py-2 text-sm hover:border-ink">← 이전</Link>}
            <span className="text-muted">{cur} / {pages}{result?.capped ? "+" : ""}</span>
            {result?.hasMore && result.lastId && <Link href={href(cur + 1, { after: result.lastId })} className="rounded-none border border-line px-3.5 py-2 text-sm hover:border-ink">다음 →</Link>}
          </nav>
        )}
      </section>
      </GalleryShuffleKeeper>
    </>
  );
}
