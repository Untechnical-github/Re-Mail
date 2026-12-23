"use client";

// スマホのキーボードが出ている間、本体（HomePage の一番外の枠）を見えている範囲（visualViewport）に合わせる
// （判定は lib/keyboardViewport.ts。README §14.1「スクロールの仕組み」。2026-12-23 本人指示）。
// ・出ている間は本体を position: fixed で見えている範囲の上端・高さに置き、data-keyboard="1" を付ける
//   （下部バー・下のセーフエリアの分の余白を取らず、入力欄をキーボードのすぐ上に置く。globals.css）
// ・ブラウザがフォーカスした欄を見せるために動かした、スクロールさせない枠（overflow: hidden）は 0 に戻し、
//   閉じたら文書の位置も 0 に戻す（押し上げられたまま入力欄の下に空白を残さない）
// ・入力欄（本文の欄・件名などの欄も）を指で動かしても画面ごと動かさない（閉じているときも。2026-12-23 00:33・00:46 本人指示）。
//   外へ伝えない枠（overscroll-behavior: contain）の中はブラウザに任せ、それ以外は指の向きにまだ動ける枠があるときだけ動かす
//   （画面の左右の端から始めた横の動きは止めない。Safari の戻る・進むスワイプが効かなくなるため。2026-12-23 16:18 本人報告）
// ・文書が動いたら（キーボードが出る・閉じる・欄にフォーカスした直後でブラウザが欄を見せている間でなければ）すぐ 0 に戻す。
//   出ているときも閉じているときも、フォーカスが残っていても戻す（入力欄の位置がずれたまま・下に空白が残ったままにしない）
import { useEffect, type RefObject } from "react";
import { ANCESTOR_MAX_DEPTH, REVEAL_GRACE_MS, canScrollBox, isBrowserEdgeSwipe, canScrollToward, containsOverscroll, isLockedBox, keyboardViewOf, type KeyboardView } from "../lib/keyboardViewport";

// 文字を入れる欄か（本文の欄は iframe なので、親の文書からは iframe がフォーカスを持つ）
function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLIFrameElement || el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

const FIXED_PROPS = ["position", "left", "right", "top", "height"] as const;

// 指の動きで動きうる枠（向きと端は動くたびに確かめる）
type DragBox = { el: HTMLElement; overflowX: string; overflowY: string };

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

    // ブラウザがフォーカスした欄を見せるために文書を動かすのを待つ期限（performance.now()）と、過ぎたら位置を確かめるタイマー
    let revealUntil = 0;
    let settleTimer = 0;
    // どの画面も文書はスクロールさせない（README §14.1）。待つ期限を過ぎていれば 0 に戻す
    const resetDocument = () => {
      if (performance.now() < revealUntil) return;
      if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
    };
    const settleLater = (ms: number) => {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => { settleTimer = 0; resetDocument(); schedule(); }, ms);
    };
    const waitReveal = () => {
      revealUntil = performance.now() + REVEAL_GRACE_MS;
      settleLater(REVEAL_GRACE_MS + 50);
    };

    const apply = () => {
      frame = 0;
      const root = rootRef.current;
      if (!root) return;
      const next = keyboardViewOf({ layoutHeight: document.documentElement.clientHeight, height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale });
      if (next.open) {
        if (!view.open) waitReveal();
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
        revealUntil = 0;
        if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
        // 閉じたあとにブラウザが遅れて文書を動かしても戻す
        settleLater(REVEAL_GRACE_MS);
      }
      view = next;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(apply); };
    // キーボードの伸び縮みの間（文字を入れる欄にフォーカスがある）はブラウザが欄を見せ終わるのを待つ
    const onResize = () => {
      if (isTypingTarget(document.activeElement)) waitReveal();
      schedule();
    };
    const onFocusIn = (e: FocusEvent) => { if (isTypingTarget(e.target instanceof Element ? e.target : null)) waitReveal(); };

    // フォーカスした欄を見せるためにブラウザ（と本文の欄の scrollIntoView）が動かした、スクロールさせない枠を 0 に戻す。
    // 動いた枠がフォーカスした欄を含むときだけ戻し、ほかの枠のプログラムからのスクロールには触らない
    const onScroll = (e: Event) => {
      const el = e.target;
      const active = document.activeElement;
      if (el === document) {
        resetDocument();
        schedule(); // 本体を見えている範囲に合わせ直す（visualViewport の scroll が来ないブラウザでもずれたまま残さない）
        return;
      }
      if (!(el instanceof HTMLElement) || el.scrollTop === 0) return;
      if (!isTypingTarget(active) || !el.contains(active)) return;
      if (isLockedBox(getComputedStyle(el).overflowY)) el.scrollTop = 0;
    };

    // 1本指の動きごとに、最初の touchmove で指の下から上へたどって動きうる枠を集める（毎回祖先の computed style を読まない）。
    // 外へ伝えない枠（overscroll-behavior: contain）の中ならブラウザに任せ、それ以外は指の向きにまだ動ける枠が無ければ止める
    // （入力欄・件名などの欄・スクロールできない所・端に着いた枠から画面ごと動かさない）
    let drag: { startX: number; startY: number; x: number; y: number; boxes: DragBox[] | null; free: boolean } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      drag = e.touches.length === 1 && t ? { startX: t.clientX, startY: t.clientY, x: t.clientX, y: t.clientY, boxes: null, free: false } : null;
    };
    const collect = (target: EventTarget | null, d: { boxes: DragBox[] | null; free: boolean }) => {
      const boxes: DragBox[] = [];
      const root = rootRef.current;
      let el: Element | null = target instanceof Element ? target : null;
      for (let i = 0; el && i < ANCESTOR_MAX_DEPTH; i++, el = el.parentElement) {
        if (el instanceof HTMLInputElement) {
          // 1行の欄は長い文字を横に送るだけ（縦の動きは画面へ伝わるので止める）
          boxes.push({ el, overflowX: "auto", overflowY: "hidden" });
        } else if (el instanceof HTMLElement) {
          const s = getComputedStyle(el);
          if (canScrollBox({ overflowX: s.overflowX, overflowY: s.overflowY, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight })) {
            // 縦だけで見る（マウスもある端末では横を止めない。globals.css）
            if (containsOverscroll(s.overscrollBehaviorY)) { d.free = true; break; }
            boxes.push({ el, overflowX: s.overflowX, overflowY: s.overflowY });
          }
        }
        if (el === root) break;
      }
      d.boxes = boxes;
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || !t || !drag) return;
      const dx = t.clientX - drag.x;
      const dy = t.clientY - drag.y;
      drag.x = t.clientX;
      drag.y = t.clientY;
      if (!e.cancelable) return;
      // 画面の端からの横の動きはブラウザの戻る・進むスワイプに任せる（スクロールできない画面でも戻れるように）
      if (isBrowserEdgeSwipe(drag.startX, window.innerWidth, t.clientX - drag.startX, t.clientY - drag.startY)) return;
      if (!drag.boxes) collect(e.target, drag);
      if (drag.free) return;
      const movable = (drag.boxes ?? []).some(({ el, overflowX, overflowY }) => canScrollToward({
        overflowX, overflowY, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft,
      }, dx, dy));
      if (!movable) e.preventDefault();
    };
    // 指を離したら、ずれていればすぐ戻す
    const onTouchEnd = () => { drag = null; resetDocument(); schedule(); };

    vv.addEventListener("resize", onResize);
    vv.addEventListener("scroll", schedule);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    document.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
    document.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });
    document.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: true });
    apply();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      if (settleTimer) clearTimeout(settleTimer);
      vv.removeEventListener("resize", onResize);
      vv.removeEventListener("scroll", schedule);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchmove", onTouchMove, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", onTouchEnd, true);
      document.removeEventListener("focusin", onFocusIn, true);
      release();
    };
  }, [rootRef]);
}
