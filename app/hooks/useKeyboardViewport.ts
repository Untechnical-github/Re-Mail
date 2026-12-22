"use client";

// スマホのキーボードが出ている間、本体（HomePage の一番外の枠）を見えている範囲（visualViewport）に合わせる
// （判定は lib/keyboardViewport.ts。README §14.1「スクロールの仕組み」。2026-12-23 本人指示）。
// ・出ている間は本体を position: fixed で見えている範囲の上端・高さに置き、data-keyboard="1" を付ける
//   （下部バー・下のセーフエリアの分の余白を取らず、入力欄をキーボードのすぐ上に置く。globals.css）
// ・ブラウザがフォーカスした欄を見せるために動かした、スクロールさせない枠（overflow: hidden）は 0 に戻し、
//   閉じたら文書の位置も 0 に戻す（押し上げられたまま入力欄の下に空白を残さない）
// ・スクロールできる枠の外（入力欄など）を指で動かしても画面ごと動かさない（閉じているときも。2026-12-23 00:33 本人指示）。
//   閉じているときに文書が動いたら（フォーカスした欄を見せる途中でなければ）0 に戻す（入力欄の下に空白を残さない）
import { useEffect, type RefObject } from "react";
import { ANCESTOR_MAX_DEPTH, canScrollBox, isLockedBox, keyboardViewOf, type KeyboardView } from "../lib/keyboardViewport";

// 文字を入れる欄か（本文の欄は iframe なので、親の文書からは iframe がフォーカスを持つ）
function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLIFrameElement || el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

const FIXED_PROPS = ["position", "left", "right", "top", "height"] as const;

export function useKeyboardViewport(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let view: KeyboardView = { open: false };
    let frame = 0;
    // fixed にした本体（閉じる・外すときはこれを戻す。本体は読み込み中の画面のあとに出るので、付けた時点の要素を覚える）
    let fixedRoot: HTMLElement | null = null;
    const release = () => {
      if (!fixedRoot) return;
      for (const p of FIXED_PROPS) fixedRoot.style.removeProperty(p);
      delete fixedRoot.dataset.keyboard;
      fixedRoot = null;
    };

    const apply = () => {
      frame = 0;
      const root = rootRef.current;
      if (!root) return;
      const next = keyboardViewOf({ layoutHeight: document.documentElement.clientHeight, height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale });
      if (next.open) {
        if (fixedRoot !== root) release();
        if (fixedRoot !== root || !view.open || view.top !== next.top || view.height !== next.height) {
          fixedRoot = root;
          root.style.position = "fixed";
          root.style.left = "0";
          root.style.right = "0";
          root.style.top = `${next.top}px`;
          root.style.height = `${next.height}px`;
          root.dataset.keyboard = "1";
        }
      } else if (view.open) {
        release();
        if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
      }
      view = next;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(apply); };

    // フォーカスした欄を見せるためにブラウザ（と本文の欄の scrollIntoView）が動かした、スクロールさせない枠を 0 に戻す。
    // 動いた枠がフォーカスした欄を含むときだけ戻し、ほかの枠のプログラムからのスクロールには触らない
    const onScroll = (e: Event) => {
      const el = e.target;
      const active = document.activeElement;
      // どの画面も文書はスクロールさせない（README §14.1）。キーボードが出る途中（文字を入れる欄にフォーカス）はブラウザに任せる
      if (el === document) {
        if (!view.open && !isTypingTarget(active) && (window.scrollX !== 0 || window.scrollY !== 0)) window.scrollTo(0, 0);
        return;
      }
      if (!(el instanceof HTMLElement) || el.scrollTop === 0) return;
      if (!isTypingTarget(active) || !el.contains(active)) return;
      if (isLockedBox(getComputedStyle(el).overflowY)) el.scrollTop = 0;
    };

    // 1回の指の動きにつき、最初の touchmove で画面ごと動かすのを止めるかを決める（毎回祖先の computed style を読まない）
    let blockDrag: boolean | null = null;
    const onTouchStart = () => { blockDrag = null; };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !e.cancelable) return;
      if (blockDrag === null) {
        blockDrag = true;
        const root = rootRef.current;
        let el: Element | null = e.target instanceof Element ? e.target : null;
        // 文字を入れる欄の中（カーソルを動かす・長い文字を送る）はブラウザに任せる
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) blockDrag = false;
        for (let i = 0; blockDrag && el && i < ANCESTOR_MAX_DEPTH; i++, el = el.parentElement) {
          if (el instanceof HTMLElement) {
            const s = getComputedStyle(el);
            if (canScrollBox({ overflowX: s.overflowX, overflowY: s.overflowY, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight })) blockDrag = false;
          }
          if (el === root) break;
        }
      }
      if (blockDrag) e.preventDefault();
    };

    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    document.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
    apply();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchmove", onTouchMove, true);
      release();
    };
  }, [rootRef]);
}
