"use client";

import { useEffect, useRef } from "react";
import { LoadingImage } from "@/components/LoadingImage";
import { drawBox, handlePoint, keyBox, moveBox, resizeBox, stageRatio, type Box, type Handle, type Size, type Target } from "@/lib/crop";

const CLICK_SLOP_PX = 6;
const CORNERS: Handle[] = ["nw", "ne", "sw", "se"];
const EDGES: Handle[] = ["n", "e", "s", "w"];
const CURSOR: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

type Drag =
  | { id: number; kind: "move"; start: Box; px: number; py: number }
  | { id: number; kind: "handle"; handle: Handle; start: Box; offX: number; offY: number }
  | { id: number; kind: "draw"; cx: number; cy: number; px: number; py: number; active: boolean };

/**
 * Whole picture with a draggable crop box on top. Everything is in fractions of the picture.
 * One set of pointer events serves mouse, pen and touch. Only the box and its handles block touch
 * scrolling; swiping elsewhere on the picture scrolls the page as usual.
 */
export function CropStage({ src, alt, db, natural, onNatural, box, target, srcSize, onChange }: {
  src: string; alt: string; db: Size | null; natural: Size | null; onNatural: (s: Size) => void;
  box: Box | null; target: Target; srcSize: Size | null; onChange: (b: Box) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const boxEl = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const ratio = stageRatio(db, natural);

  // A cached image can finish loading before React attaches onLoad.
  useEffect(() => {
    const img = stage.current?.querySelector("img");
    if (img?.complete && img.naturalWidth > 0) onNatural({ width: img.naturalWidth, height: img.naturalHeight });
  }, [src, onNatural]);

  const ready = !!(natural && box && srcSize);
  const point = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  function downOnBox(e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (!ready || drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    boxEl.current?.focus({ preventScroll: true }); // no preventDefault: it would stop the box getting focus
    const p = point(e);
    drag.current = { id: e.pointerId, kind: "move", start: box!, px: p.x, py: p.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function downOnHandle(e: React.PointerEvent<HTMLDivElement>, handle: Handle) {
    e.stopPropagation();
    if (!ready || drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    boxEl.current?.focus({ preventScroll: true });
    const p = point(e);
    const at = handlePoint(box!, handle);
    // Remember where inside the 44px handle it was grabbed so the corner doesn't jump to the pointer.
    drag.current = { id: e.pointerId, kind: "handle", handle, start: box!, offX: at.x - p.x, offY: at.y - p.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function downOnStage(e: React.PointerEvent<HTMLDivElement>) {
    if (!ready || drag.current || e.pointerType === "touch" || e.button !== 0) return;
    const p = point(e);
    drag.current = { id: e.pointerId, kind: "draw", cx: e.clientX, cy: e.clientY, px: p.x, py: p.y, active: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id || !srcSize) return;
    const p = point(e);
    if (d.kind === "move") onChange(moveBox(d.start, p.x - d.px, p.y - d.py));
    else if (d.kind === "handle") onChange(resizeBox(d.start, d.handle, p.x + d.offX, p.y + d.offY, srcSize, target));
    else {
      if (!d.active && Math.hypot(e.clientX - d.cx, e.clientY - d.cy) < CLICK_SLOP_PX) return;
      d.active = true;
      onChange(drawBox(d.px, d.py, p.x, p.y, srcSize, target));
    }
  }

  function onEnd(e: React.PointerEvent) {
    if (drag.current && e.pointerId === drag.current.id) drag.current = null;
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!box || !srcSize) return;
    const next = keyBox(box, e.key, e.shiftKey, srcSize, target);
    if (!next) return;
    e.preventDefault(); // arrows must not scroll the page
    onChange(next);
  }

  const pct = (v: number) => `${v * 100}%`;
  const handles = target ? CORNERS : [...CORNERS, ...EDGES];

  return (
    <div
      ref={stage}
      className="relative select-none bg-line"
      style={{ aspectRatio: `${ratio}`, width: `min(100%, calc(70vh * ${ratio}))`, cursor: ready ? "crosshair" : undefined }}
      onPointerDown={downOnStage}
      onPointerMove={onMove}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
    >
      <LoadingImage key={src} src={src} alt={alt} sizes="(min-width:1024px) 720px, 100vw" priority className="pointer-events-none object-contain"
        onLoad={(e) => onNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} />
      {ready && box && (
        <>
          {/* Dim everything outside the box */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bg-black/55" style={{ height: pct(box.y) }} />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/55" style={{ height: pct(1 - box.y - box.h) }} />
          <div aria-hidden className="pointer-events-none absolute left-0 bg-black/55" style={{ top: pct(box.y), height: pct(box.h), width: pct(box.x) }} />
          <div aria-hidden className="pointer-events-none absolute right-0 bg-black/55" style={{ top: pct(box.y), height: pct(box.h), width: pct(1 - box.x - box.w) }} />
          <div
            ref={boxEl}
            tabIndex={0}
            role="group"
            aria-label="자를 부분. 화살표 키로 옮기고, Shift와 화살표 키로 크기를 바꿔요."
            onPointerDown={downOnBox}
            onKeyDown={onKeyDown}
            className="absolute cursor-move border border-white outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            style={{ left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h), touchAction: "none" }}
          >
            {/* Rule-of-thirds lines */}
            <div aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
              {Array.from({ length: 9 }, (_, i) => <div key={i} className="border border-white/40" />)}
            </div>
            {handles.map((h) => {
              const at = handlePoint({ x: 0, y: 0, w: 1, h: 1 }, h);
              return (
                <div
                  key={h}
                  aria-hidden
                  onPointerDown={(e) => downOnHandle(e, h)}
                  className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                  style={{ left: pct(at.x), top: pct(at.y), cursor: CURSOR[h], touchAction: "none" }}
                >
                  <span className="block h-3.5 w-3.5 border-2 border-white bg-ink shadow" />
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
