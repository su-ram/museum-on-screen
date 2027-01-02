"use client";

import { useState } from "react";

// How long to wait for the server to start answering: its longest museum limit (90s) plus making the image.
// The download itself isn't timed here; a large original on a slow connection may take minutes.
const ANSWER_TIMEOUT_MS = 120_000;

/**
 * Download link that works like a normal <a href> without JS, but with JS shows a "creating…" state
 * while the server renders the wallpaper (can take several seconds), then saves the file.
 * Errors from the server are shown inline instead of navigating to a raw JSON page.
 */
export function DownloadLink({
  href, className, busyClassName = "", children, busyLabel = "만드는 중…",
}: { href: string; className?: string; busyClassName?: string; children: React.ReactNode; busyLabel?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let "open in new tab" etc. work
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ANSWER_TIMEOUT_MS);
    try {
      const res = await fetch(href, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "다운로드하지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "museum-on-screen.jpg";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setError(
        ctrl.signal.aborted
          ? "시간이 너무 오래 걸려서 멈췄어요. 미술관 서버가 느린 것 같아요. 잠시 후 다시 시도해 주세요."
          : err instanceof TypeError // what browsers throw when the connection breaks, also halfway through the file
            ? "내려받다가 연결이 끊겼어요. 미술관 서버나 인터넷 연결이 불안정한 것 같아요. 잠시 후 다시 시도해 주세요."
            : (err as Error).message,
      );
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  }

  return (
    <>
      <a
        href={href}
        onClick={onClick}
        aria-busy={busy}
        className={`${className ?? ""} ${busy ? `animate-pulse cursor-progress ${busyClassName}` : ""}`}
      >
        {busy ? busyLabel : children}
      </a>
      {error && <span role="alert" className="mt-1 block basis-full text-xs text-red-600">{error}</span>}
    </>
  );
}
