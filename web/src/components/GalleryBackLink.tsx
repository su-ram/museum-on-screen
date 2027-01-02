"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { GALLERY_FROM_KEY } from "@/lib/paging";

/** "← 갤러리": goes back when this artwork was opened from the gallery (same order), otherwise to the gallery. */
export function GalleryBackLink({ className, children }: { className?: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Link
      href="/#gallery"
      className={className}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        try {
          if (sessionStorage.getItem(GALLERY_FROM_KEY) !== pathname || window.history.length <= 1) return;
          sessionStorage.removeItem(GALLERY_FROM_KEY);
        } catch { return; }
        e.preventDefault();
        router.back();
      }}
    >
      {children}
    </Link>
  );
}
