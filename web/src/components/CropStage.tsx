"use client";

import { useRef, useState } from "react";
import { LoadingImage } from "@/components/LoadingImage";
import { drawRect, growRect, moveRect, resizeRect, type CropSpec, type Handle, type Rect } from "@/lib/crop";

const CORNERS: Handle[] = ["nw", "ne", "se", "sw"];
const SIDES: Handle[] = ["n", "e", "s", "w"];
const CURSOR: Record<Handle, string> = {
  nw: "cursor-nwse-resize", se: "cursor-nwse-resize", ne: "cursor-nesw-resize", sw: "cursor-nesw-resize",
  n: "cursor-ns-resize", s: "cursor-ns-resize", e: "cursor-ew-resize", w: "cursor-ew-resize",
};
const KEY_STEP = 0.01;
/** A click that barely moves shouldn't replace the chosen area. */
const DRAW_AFTER_PX = 6;

type Drag =
  | { kind: "move"; from: Rect; px: number; py: number }
  | { kind: "resize"; from: Rect; handle: Handle; dx: number; dy: number }
  | { kind: "draw"; px: number; py: number; clientX: number; clientY: number; drawing: boolean };

/** The whole artwork with a box on it: drag the box to move it, a corner to resize it, or outside it to draw a new one. */
export function CropStage({ src, alt, spec, rect, onChange, onShape }: {
  src: string; alt: string; spec: CropSpec; rect: Rect; onChange: (r: Rect) => void;
  /** Reports width / height of the picture once it has loaded. */
  onShape: (ratio: number) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [ready, setReady] = useState(false);

  const at = (e: React.PointerEvent) => {
    const b = stage.current!.getBoundingClientRect();
    return { px: (e.clientX - b.left) / b.width, py: (e.clientY - b.top) / b.height };
  };

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!ready || drag.current || !e.isPrimary || e.button !== 0) return;
    const { px, py } = at(e);
    const el = e.target as HTMLElement;
    const handle = el.closest<HTMLElement>("[data-handle]")?.dataset.handle as Handle | undefined;
    if (handle) {
      // Where on the handle it was grabbed, so the corner doesn't jump to the pointer.
      const cornerX = handle.includes("w") ? rect.x : rect.x + rect.w;
      const cornerY = handle.includes("n") ? rect.y : rect.y + rect.h;
      drag.current = { kind: "resize", from: rect, handle, dx: cornerX - px, dy: cornerY - py };
    } else if (el.closest("[data-crop-box]")) {
      drag.current = { kind: "move", from: rect, px, py };
    } else if (e.pointerType !== "touch") {
      drag.current = { kind: "draw", px, py, clientX: e.clientX, clientY: e.clientY, drawing: false };
    } else {
      return; // a finger outside the box scrolls the page
    }
    stage.current!.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    const { px, py } = at(e);
    if (d.kind === "move") onChange(moveRect(d.from, px - d.px, py - d.py));
    else if (d.kind === "resize") onChange(resizeRect(spec, d.from, d.handle, px + d.dx, py + d.dy));
    else {
      d.drawing ||= Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) > DRAW_AFTER_PX;
      if (d.drawing) onChange(drawRect(spec, d.px, d.py, px, py));
    }
  }

  const stop = (e: React.PointerEvent) => { if (e.isPrimary) drag.current = null; };

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const dx = e.key === "ArrowRight" ? KEY_STEP : e.key === "ArrowLeft" ? -KEY_STEP : 0;
    const dy = e.key === "ArrowDown" ? KEY_STEP : e.key === "ArrowUp" ? -KEY_STEP : 0;
    if (!dx && !dy) return;
    e.preventDefault(); // don't scroll the page
    onChange(e.shiftKey ? growRect(spec, rect, dx, dy) : moveRect(rect, dx, dy));
  }

  const ratio = spec.source.width / spec.source.height;
  const box = { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` };

  return (
    <div
      ref={stage}
      className="relative select-none bg-line"
      style={{ aspectRatio: `${ratio}`, width: `min(100%, calc(70vh * ${ratio}))`, cursor: ready ? "crosshair" : undefined }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
    >
      <div className="absolute inset-0 overflow-hidden">
        <LoadingImage
          src={src}
          alt={alt}
          sizes="(min-width:1024px) 720px, 100vw"
          priority
          draggable={false}
          className="object-fill"
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalWidth && naturalHeight) onShape(naturalWidth / naturalHeight);
            setReady(true);
          }}
          onError={() => setReady(false)}
        />
        {/* Everything outside the box is dimmed; clipped here so the handles below aren't. */}
        {ready && <div aria-hidden className="absolute shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]" style={box} />}
      </div>

      {ready && (
        <div
          data-crop-box
          tabIndex={0}
          role="group"
          aria-label="자를 부분. 화살표로 옮기고, Shift와 화살표로 크기를 바꿔요."
          onKeyDown={onKeyDown}
          className="absolute cursor-move touch-none outline outline-1 outline-white focus-visible:outline-2 focus-visible:outline-accent"
          style={box}
        >
          {/* Thirds, to help place the subject */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1/3 h-1/3 border-y border-white/40" />
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-1/3 w-1/3 border-x border-white/40" />
          {[...(spec.target ? [] : SIDES), ...CORNERS].map((h) => (
            // 44px to touch, 14px to see
            <span
              key={h}
              data-handle={h}
              aria-hidden
              className={`absolute flex size-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center ${CURSOR[h]}`}
              style={{ left: h.includes("w") ? "0%" : h.includes("e") ? "100%" : "50%", top: h.includes("n") ? "0%" : h.includes("s") ? "100%" : "50%" }}
            >
              <span className="size-3.5 border border-ink/60 bg-white shadow" />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
