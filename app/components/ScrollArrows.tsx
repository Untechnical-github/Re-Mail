"use client";

// 横にスクロールするタブバーが見切れているとき、左右の端に丸い矢印のボタンを重ねる（マウスのある端末だけ。2026-12-23 本人指示）。
// カーソルが段の左半分なら左、右半分なら右の矢印だけを出す（段の外では出さない）。
// 押すと見えている幅の半分ずつ滑らせる（lib/scrollArrows.ts）。置き場所は scroller と同じ relative の箱の中
import { useEffect, useState, type RefObject } from "react";
import { scrollArrowSides, scrollArrowStep, scrollArrowsForPointer } from "../lib/scrollArrows";
import { smoothScrollBehavior } from "../lib/motion";

export function ScrollArrows({ scrollerRef, enabled, contentKey }: {
  scrollerRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  /** 中身（タブの並び）が変わったら見切れ方を測り直す */
  contentKey: string;
}) {
  const [sides, setSides] = useState({ left: false, right: false });
  // カーソルの横位置（段の上にあるときだけ）。左半分なら左の矢印、右半分なら右の矢印だけを出す
  const [pointer, setPointer] = useState<{ x: number; left: number; width: number } | null>(null);
  useEffect(() => {
    const el = scrollerRef.current;
    if (!enabled || !el) { setSides({ left: false, right: false }); return; }
    const measure = () => {
      const next = scrollArrowSides(el.scrollLeft, el.scrollWidth, el.clientWidth);
      setSides((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    // 幅（ウィンドウ・ナビゲーションバー）とタブの大きさが変わったときも測り直す
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) { ro.observe(el); Array.from(el.children).forEach((c) => ro.observe(c)); }
    return () => { el.removeEventListener("scroll", measure); ro?.disconnect(); };
  }, [scrollerRef, enabled, contentKey]);
  useEffect(() => {
    const box = scrollerRef.current?.parentElement;
    if (!enabled || !box) { setPointer(null); return; }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const r = box.getBoundingClientRect();
      setPointer((prev) => {
        const half = r.left + r.width / 2;
        // 左右の半分が変わらない間は state を作り直さない
        if (prev && prev.left === r.left && prev.width === r.width && (prev.x < half) === (e.clientX < half)) return prev;
        return { x: e.clientX, left: r.left, width: r.width };
      });
    };
    const leave = () => setPointer(null);
    box.addEventListener("pointermove", move, { passive: true });
    box.addEventListener("pointerleave", leave);
    return () => { box.removeEventListener("pointermove", move); box.removeEventListener("pointerleave", leave); setPointer(null); };
  }, [scrollerRef, enabled]);

  const scrollBy = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (el) el.scrollBy({ left: dir * scrollArrowStep(el.clientWidth), behavior: smoothScrollBehavior() });
  };
  const button = (dir: -1 | 1) => (
    <button type="button" tabIndex={-1} data-no-nav-swipe aria-label={dir < 0 ? "左へスクロール" : "右へスクロール"} title={dir < 0 ? "左へスクロール" : "右へスクロール"}
      onClick={(e) => { e.stopPropagation(); scrollBy(dir); }}
      className={`absolute top-1/2 -translate-y-1/2 ${dir < 0 ? "left-1" : "right-1"} w-7 h-7 flex items-center justify-center rounded-full bg-surface border border-line shadow-sm text-fg-3 hover:text-fg hover:bg-hover transition-colors`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
        <path d={dir < 0 ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
      </svg>
    </button>
  );
  const shown = scrollArrowsForPointer(sides, pointer ? pointer.x : null, pointer ? pointer.left : 0, pointer ? pointer.width : 0);
  return (
    <>
      {shown.left && button(-1)}
      {shown.right && button(1)}
    </>
  );
}
