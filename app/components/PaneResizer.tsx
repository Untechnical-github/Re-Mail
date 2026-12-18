"use client";

// 左の画面の右端に置く、横幅を変える境界（PCの新しいUIだけ。2026-12-18）。
// ホバーすると↔を出し、ドラッグ（またはキーボードの←→）で幅を変える。最小・最大で止まる。
// 親（左の画面）は relative であること
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clampPaneWidth, PANE_KEY_STEP, PANE_WIDTH_MAX, PANE_WIDTH_MIN, paneMaxForViewport } from "../lib/paneWidth";

export function PaneResizer({ width, onChange, label, leftOffset = 0 }: { width: number; onChange: (w: number) => void; label: string; leftOffset?: number }) {
  const drag = useRef<{ x: number; w: number } | null>(null);
  const [active, setActive] = useState(false);
  const max = () => clampPaneWidth(PANE_WIDTH_MAX, paneMaxForViewport(window.innerWidth, leftOffset));
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width };
    setActive(true);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) onChange(clampPaneWidth(d.w + e.clientX - d.x, max()));
  };
  const onUp = () => { drag.current = null; setActive(false); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    onChange(clampPaneWidth(width + (e.key === "ArrowRight" ? PANE_KEY_STEP : -PANE_KEY_STEP), max()));
  };
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} aria-valuemin={PANE_WIDTH_MIN} aria-valuemax={PANE_WIDTH_MAX} aria-valuenow={width}
      tabIndex={0} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
      onClick={(e) => e.stopPropagation()}
      className="group absolute top-0 -right-1.5 h-full w-3 z-30 cursor-col-resize touch-none flex items-center justify-center outline-none">
      <span aria-hidden="true" className={`absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-primary transition-opacity ${active ? "opacity-100" : "opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60"}`} />
      <span aria-hidden="true" className={`relative w-6 h-6 rounded-full bg-surface border border-line shadow-pop text-fg-3 flex items-center justify-center transition-opacity ${active ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}>
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M3 12h18" /></svg>
      </span>
    </div>
  );
}
