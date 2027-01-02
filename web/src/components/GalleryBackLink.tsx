"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

/** sessionStorage key: path of the artwork last opened from the gallery. It is never cleared, so back/forward/back keeps the order. */
export const GALLERY_ARTWORK_KEY = "gallery-artwork";

/** "← 갤러리": goes back when this artwork was opened from the gallery (same order), otherwise to /#gallery. */
export function GalleryBackLink() {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Link
      href="/#gallery"
      className="text-sm text-muted hover:text-ink"
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        let from: string | null = null;
        try {
          from = window.sessionStorage.getItem(GALLERY_ARTWORK_KEY);
        } catch {} // storage unavailable: fall back to the plain link
        if (from && from === pathname && window.history.length > 1) {
          e.preventDefault();
          router.back();
        }
      }}
    >
      ← 갤러리
    </Link>
  );
}
