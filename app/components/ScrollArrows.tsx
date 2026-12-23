"use client";

// 横にスクロールするタブバーが見切れているとき、左右の端に丸い矢印のボタンを重ねる（マウスのある端末だけ。2026-12-23 本人指示）。
// 押すと見えている幅の半分ずつ滑らせる（lib/scrollArrows.ts）。置き場所は scroller と同じ relative の箱の中
import { useEffect, useState, type RefObject } from "react";
import { scrollArrowSides, scrollArrowStep } from "../lib/scrollArrows";
import { smoothScrollBehavior } from "../lib/motion";

export function ScrollArrows({ scrollerRef, enabled, contentKey }: {
  scrollerRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  /** 中身（タブの並び）が変わったら見切れ方を測り直す */
  contentKey: string;
}) {
  const [sides, setSides] = useState({ left: false, right: false });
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
  return (
    <>
      {sides.left && button(-1)}
      {sides.right && button(1)}
    </>
  );
}
