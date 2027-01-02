"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { OPENED_KEY } from "./GalleryShuffleKeeper";

/** "← 갤러리": goes back when this artwork was opened from the gallery (same order), else to /#gallery. */
export function GalleryBackLink() {
  const router = useRouter();
  const pathname = usePathname();

  function onClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    let opened: string | null = null;
    try { opened = sessionStorage.getItem(OPENED_KEY); } catch { /* storage unavailable */ }
    if (opened && opened === pathname) {
      e.preventDefault();
      router.back();
    }
  }

  return <Link href="/#gallery" onClick={onClick} className="text-sm text-muted hover:text-ink">← 갤러리</Link>;
}
