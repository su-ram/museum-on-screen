"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { withoutShuffle, withShuffle } from "@/lib/paging";
import { GALLERY_ARTWORK_KEY } from "./GalleryBackLink";

const current = () => window.location.pathname + window.location.search + window.location.hash;

/**
 * Keeps the first page "fresh on every open" while making "back" return to the same order:
 * - on the first page the address carries no `shuffle` (so reloading reshuffles);
 * - the moment a link inside the gallery is pressed, the current seed is put into the address of that history entry.
 * The first argument of replaceState is null on purpose: passing window.history.state makes Next treat it as its
 * own entry and not update useSearchParams.
 */
export function GalleryShuffleKeeper({ seed, firstPage, children }: { seed?: number; firstPage: boolean; children: ReactNode }) {
  const shuffle = useSearchParams().get("shuffle");
  const pinned = useRef<string | null>(null);

  useEffect(() => {
    if (!firstPage || shuffle === null || pinned.current === shuffle) return;
    window.history.replaceState(null, "", withoutShuffle(current()));
  }, [firstPage, shuffle]); // the value itself: pressing shuffle again must strip again

  return (
    <div
      onClickCapture={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const a = (e.target as Element).closest?.("a");
        if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
        const url = new URL(a.href, window.location.href);
        if (url.origin !== window.location.origin) return;
        if (url.pathname.startsWith("/artworks/")) {
          try {
            window.sessionStorage.setItem(GALLERY_ARTWORK_KEY, url.pathname);
          } catch {} // storage unavailable: "← 갤러리" falls back to the plain link
        }
        if (firstPage && seed) {
          pinned.current = String(seed);
          window.history.replaceState(null, "", withShuffle(current(), seed));
        }
      }}
    >
      {children}
    </div>
  );
}
