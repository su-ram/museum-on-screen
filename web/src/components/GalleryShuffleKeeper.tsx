"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { withoutShuffle, withShuffle } from "@/lib/paging";

/** sessionStorage key: path of the artwork opened from the gallery (read by GalleryBackLink). */
export const OPENED_KEY = "gallery-opened";

const current = () => window.location.pathname + window.location.search + window.location.hash;

/**
 * Keeps the gallery order stable when leaving and coming back, yet fresh on every new open:
 * - on the first page the URL carries no `shuffle` (so a reload reshuffles);
 * - when a link inside the gallery is clicked, the current seed is put back into the URL first, so any way of
 *   coming back (browser back, "← 갤러리") shows the same order.
 * The first argument of replaceState is always null so Next does not mistake it for its own history state.
 */
export function GalleryShuffleKeeper({ seed, first, children }: { seed: number | null; first: boolean; children: React.ReactNode }) {
  const shuffle = useSearchParams().get("shuffle");

  useEffect(() => {
    if (!first || shuffle === null) return;
    window.history.replaceState(null, "", withoutShuffle(current()));
  }, [first, shuffle]);

  function onClickCapture(e: React.MouseEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest?.("a");
    if (!a || !e.currentTarget.contains(a)) return;
    const href = a.getAttribute("href") ?? "";
    if ((a.target && a.target !== "_self") || a.hasAttribute("download") || href.startsWith("/api/")) return;
    if (href.startsWith("/artworks/")) {
      try { sessionStorage.setItem(OPENED_KEY, href.split(/[?#]/)[0]); } catch { /* storage unavailable */ }
    }
    if (first && seed) window.history.replaceState(null, "", withShuffle(current(), seed));
  }

  return <div onClickCapture={onClickCapture}>{children}</div>;
}
