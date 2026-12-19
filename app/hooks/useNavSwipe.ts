"use client";

// 横スライドでナビゲーションバーを切り替える（設定の「横スライドの動作」で「ナビゲーションバーを切り替える」。新しいUIだけ。2026-12-19）。
// ホームの一覧・検索・設定の画面に付け、左へ払うと次（ホーム→検索→設定）、右へ払うと前へ移る。行き来はナビバーのボタンと同じ（NavBar.tsx の navPageControls）。
// 入力欄・横にスクロールする所から始めた指と、2本指は受けない
import { useRef, type TouchEvent } from "react";
import type { MailAppHook } from "./useMailApp";
import { navPageControls } from "../components/NavBar";
import { swipeAxis, swipeResult } from "../lib/accountTabs";
import { adjacentNavPage } from "../lib/chatListUi";

type NavGesture = { x: number; y: number; dx: number; axis: "x" | "y" | null; lastX: number; lastT: number; velocity: number; width: number };

// 指を置いた所が、横の動きをほかに使う所か（入力欄・横にスクロールする箱）。画面の上に開いたシート（React の木では画面の子）の中も受けない
function usesHorizontal(target: EventTarget | null, root: Element | null): boolean {
  let el = target instanceof Element ? target : null;
  if (el?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [data-no-nav-swipe]")) return true;
  for (let i = 0; el && el !== root && i < 32; i++, el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === "auto" || ox === "scroll") return true;
    }
  }
  return false;
}

export function useNavSwipe(app: MailAppHook, enabled: boolean) {
  const gestureRef = useRef<NavGesture | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    gestureRef.current = null;
    if (!enabled || e.touches.length !== 1 || usesHorizontal(e.target, e.currentTarget)) return;
    const t = e.touches[0];
    gestureRef.current = { x: t.clientX, y: t.clientY, dx: 0, axis: null, lastX: t.clientX, lastT: performance.now(), velocity: 0, width: e.currentTarget.clientWidth };
  };
  const onTouchMove = (e: TouchEvent) => {
    const g = gestureRef.current;
    if (!g) return;
    if (e.touches.length !== 1) { gestureRef.current = null; return; }
    const t = e.touches[0];
    const dx = t.clientX - g.x;
    if (!g.axis) {
      g.axis = swipeAxis(dx, t.clientY - g.y);
      if (g.axis === "y") { gestureRef.current = null; return; }
    }
    const now = performance.now();
    if (now > g.lastT) g.velocity = (t.clientX - g.lastX) / (now - g.lastT);
    g.lastX = t.clientX;
    g.lastT = now;
    g.dx = dx;
  };
  // 移ったら true（呼ぶ側は、そのあとに来るクリックを受けない）
  const onTouchEnd = (): boolean => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g || g.axis !== "x") return false;
    const nav = navPageControls(app);
    const prev = adjacentNavPage(nav.current, -1), next = adjacentNavPage(nav.current, 1);
    const result = swipeResult(g.dx, g.width, g.velocity, !!prev, !!next);
    const target = result < 0 ? prev : result > 0 ? next : null;
    if (!target) return false;
    nav.go(target);
    return true;
  };
  const onTouchCancel = () => { gestureRef.current = null; };
  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel };
}
