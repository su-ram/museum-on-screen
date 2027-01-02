"use client";

import { useRef, useState } from "react";
import { LoadingImage } from "@/components/LoadingImage";
import {
  boxFromAnchor, CLICK_SLOP_PX, keyBox, moveBox, resizeCorner, resizeEdge,
  type Box, type Corner, type Edge, type Point, type Size, type Spec,
} from "@/lib/crop";

type Drag =
  | { kind: "move"; start: Point; box: Box }
  | { kind: "corner"; corner: Corner; box: Box }
  | { kind: "edge"; edge: Edge; box: Box }
  | { kind: "draw"; start: Point; startClient: Point; active: boolean };

const CORNERS: { id: Corner; pos: string; cursor: string }[] = [
  { id: "nw", pos: "left-0 top-0 -translate-x-1/2 -translate-y-1/2", cursor: "cursor-nwse-resize" },
  { id: "ne", pos: "left-full top-0 -translate-x-1/2 -translate-y-1/2", cursor: "cursor-nesw-resize" },
  { id: "sw", pos: "left-0 top-full -translate-x-1/2 -translate-y-1/2", cursor: "cursor-nesw-resize" },
  { id: "se", pos: "left-full top-full -translate-x-1/2 -translate-y-1/2", cursor: "cursor-nwse-resize" },
];
// Each side is a 44px-thick strip centred on the line; the corner handles sit on top of its ends.
const EDGES: { id: Edge; cls: string }[] = [
  { id: "n", cls: "left-0 right-0 top-0 h-11 -translate-y-1/2 cursor-ns-resize" },
  { id: "s", cls: "left-0 right-0 top-full h-11 -translate-y-1/2 cursor-ns-resize" },
  { id: "w", cls: "top-0 bottom-0 left-0 w-11 -translate-x-1/2 cursor-ew-resize" },
  { id: "e", cls: "top-0 bottom-0 left-full w-11 -translate-x-1/2 cursor-ew-resize" },
];

/**
 * The picture with a draggable crop box on top (pointer events: mouse, touch and pen share one code path).
 * `box` is in fractions of the whole picture. No `artwork-frame` here: its hover lift would make the
 * picture move under the pointer, and its overflow-hidden would clip the corner handles.
 */
export function CropStage({ src, alt, size, spec, box, onBox, onShown, label }: {
  src: string; alt: string; size: Size; spec: Spec; box: Box; onBox: (b: Box) => void;
  onShown: (s: Size) => void; label: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [shown, setShown] = useState(false);
  const ratio = size.width / size.height;

  const point = (e: React.PointerEvent): Point => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const begin = (e: React.PointerEvent, d: Drag) => {
    e.stopPropagation();
    e.preventDefault();
    stage.current!.setPointerCapture(e.pointerId);
    drag.current = d;
  };

  const onStageDown = (e: React.PointerEvent) => {
    // Touch outside the box scrolls the page as usual; only a mouse/pen draws a new box.
    if (!shown || e.pointerType === "touch" || e.button !== 0) return;
    begin(e, { kind: "draw", start: point(e), startClient: { x: e.clientX, y: e.clientY }, active: false });
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    if (d.kind === "move") onBox(moveBox(d.box, p.x - d.start.x, p.y - d.start.y, spec));
    else if (d.kind === "corner") onBox(resizeCorner(d.box, d.corner, p, spec));
    else if (d.kind === "edge") onBox(resizeEdge(d.box, d.edge, p, spec));
    else {
      if (!d.active && Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) < CLICK_SLOP_PX) return;
      d.active = true;
      onBox(boxFromAnchor(d.start, p, spec));
    }
  };
  const end = (e: React.PointerEvent) => {
    if (drag.current && stage.current?.hasPointerCapture(e.pointerId)) stage.current.releasePointerCapture(e.pointerId);
    drag.current = null;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = keyBox(box, e.key, e.shiftKey, spec);
    if (!next) return;
    e.preventDefault(); // arrows must not scroll the page
    onBox(next);
  };

  const pct = (v: number) => `${v * 100}%`;
  return (
    <div
      ref={stage}
      onPointerDown={onStageDown}
      onPointerMove={onMove}
      onPointerUp={end}
      onPointerCancel={end}
      className="relative select-none bg-line shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_10px_24px_-10px_rgb(0_0_0/0.3)]"
      style={{ aspectRatio: `${ratio}`, width: `min(100%, calc(70vh * ${ratio}))`, cursor: shown ? "crosshair" : undefined }}
    >
      <div className="absolute inset-0 overflow-hidden">
        <LoadingImage
          src={src}
          alt={alt}
          sizes="(min-width:1024px) 720px, 100vw"
          priority
          draggable={false}
          className="object-contain"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0) onShown({ width: img.naturalWidth, height: img.naturalHeight });
            setShown(true);
          }}
        />
        {shown && (
          <div
            aria-hidden
            className="pointer-events-none absolute shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]"
            style={{ left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h) }}
          />
        )}
      </div>
      {shown && (
        <div
          role="group"
          tabIndex={0}
          aria-label={label}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => e.button === 0 && begin(e, { kind: "move", start: point(e), box })}
          className="absolute cursor-move touch-none border border-white/90 outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
          style={{ left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h) }}
        >
          <div aria-hidden className="pointer-events-none absolute inset-0">
            {[1 / 3, 2 / 3].map((t) => (
              <span key={`v${t}`} className="absolute inset-y-0 w-px bg-white/50" style={{ left: pct(t) }} />
            ))}
            {[1 / 3, 2 / 3].map((t) => (
              <span key={`h${t}`} className="absolute inset-x-0 h-px bg-white/50" style={{ top: pct(t) }} />
            ))}
          </div>
          {!spec.aspect && EDGES.map((h) => (
            <span
              key={h.id}
              onPointerDown={(e) => e.button === 0 && begin(e, { kind: "edge", edge: h.id, box })}
              className={`absolute touch-none ${h.cls}`}
            />
          ))}
          {CORNERS.map((h) => (
            <span
              key={h.id}
              onPointerDown={(e) => e.button === 0 && begin(e, { kind: "corner", corner: h.id, box })}
              className={`absolute flex h-11 w-11 touch-none items-center justify-center ${h.pos} ${h.cursor}`}
            >
              <span className="h-3.5 w-3.5 border-2 border-white bg-ink/70" />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
