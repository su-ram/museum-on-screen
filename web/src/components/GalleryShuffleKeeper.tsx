"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { GALLERY_FROM_KEY, withShuffle, withoutShuffle } from "@/lib/paging";

/**
 * Keeps the gallery order stable while you look around, but fresh on every open:
 * - on the first page the URL has no `shuffle` (so a reload shuffles again);
 * - when a link inside the gallery is clicked, the current seed is written into the URL first, so coming
 *   back (browser back, "← 갤러리") shows the same order.
 */
export function GalleryShuffleKeeper({ seed, first, children }: { seed?: number; first: boolean; children: React.ReactNode }) {
  const params = useSearchParams();
  const hasShuffle = params.has("shuffle");

  useEffect(() => {
    if (!first || !hasShuffle) return;
    const { pathname, search, hash } = window.location;
    window.history.replaceState(window.history.state, "", withoutShuffle(pathname + search + hash));
  }, [first, hasShuffle]);

  function onClickCapture(e: React.MouseEvent<HTMLElement>) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest?.("a");
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
    const to = new URL(a.href, window.location.href);
    if (to.origin !== window.location.origin || to.pathname.startsWith("/api/")) return;
    if (to.pathname.startsWith("/artworks/")) {
      try { sessionStorage.setItem(GALLERY_FROM_KEY, to.pathname); } catch { /* storage unavailable: the link still works */ }
    }
    if (!first || !seed) return; // from page 2 on, the URL already carries the seed
    const { pathname, search, hash } = window.location;
    window.history.replaceState(window.history.state, "", withShuffle(pathname + search + hash, seed));
  }

  return <div className="contents" onClickCapture={onClickCapture}>{children}</div>;
}
