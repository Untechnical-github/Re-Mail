"use client";

// スクロールの動きに追随して「隠す／出す」の進み具合（0〜1）を動かす共通の仕組み。
// タブバー・ナビゲーションバー（HomePage）と、作成画面の差出人〜宛先の入力欄（ComposeNewChatModal）が同じ動きになるよう、
// 追随（毎フレーム行き先へ寄せる）と、止まったあとの近いほうへの寄せを1か所にまとめる（2026-12-21 本人指示）。
// 進み具合の計算は lib/navVisibility.ts。描くのは呼び出し側（draw。CSS 変数へ入れるなど）
import { useRef } from "react";
import { navProgressOnScroll, navSnapTarget } from "../lib/navVisibility";

export function useNavProgress(draw: (progress: number) => void) {
  // progressRef は今描いている進み具合、targetRef はスクロール量から決まる行き先。
  // スクロールのたびにそのまま描くと、イベントの間隔のばらつきがそのまま動きのぎこちなさになるため、
  // 行き先へ毎フレーム少しずつ寄せて描く（慣性スクロール中も追随し、指の動きからは大きく遅れない）
  const progressRef = useRef(0);
  const targetRef = useRef(0);
  const animRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; raf: number | null; lastAt: number; snapping: boolean }>({ timer: null, raf: null, lastAt: 0, snapping: false });
  const drawRef = useRef(draw);
  drawRef.current = draw;

  const drawProgress = (progress: number) => {
    progressRef.current = progress;
    drawRef.current(progress);
  };
  const apply = (progress: number) => {
    targetRef.current = progress;
    drawProgress(progress);
  };
  const cancel = () => {
    if (animRef.current.timer) clearTimeout(animRef.current.timer);
    if (animRef.current.raf) cancelAnimationFrame(animRef.current.raf);
    animRef.current = { timer: null, raf: null, lastAt: 0, snapping: false };
  };
  // 行き先へ滑らかに寄せる。寄せ具合は経過時間で決めるので、フレームの間隔がばらついても速さが変わらない
  const follow = () => {
    if (animRef.current.raf) return;
    animRef.current.lastAt = performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - animRef.current.lastAt));
      animRef.current.lastAt = now;
      const target = targetRef.current;
      const current = progressRef.current;
      const next = current + (target - current) * (1 - Math.exp(-dt / 45));
      if (Math.abs(target - next) < 0.001) { drawProgress(target); animRef.current.raf = null; return; }
      drawProgress(next);
      animRef.current.raf = requestAnimationFrame(step);
    };
    animRef.current.raf = requestAnimationFrame(step);
  };
  // スクロールが止まったら半端な位置のままにせず、近いほうへ滑らかに寄せる（Safari のツールバーと同じ）。
  // 慣性スクロールのイベントの切れ目で寄せ始めないよう、少し長めに待つ
  const scheduleSnap = (scrollTop: number) => {
    if (animRef.current.timer) clearTimeout(animRef.current.timer);
    animRef.current.timer = setTimeout(() => {
      animRef.current.timer = null;
      const from = targetRef.current;
      if (from <= 0 || from >= 1) return;
      const target = navSnapTarget(from, scrollTop);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { apply(target); return; }
      if (animRef.current.raf) cancelAnimationFrame(animRef.current.raf);
      animRef.current.snapping = true;
      const startedAt = performance.now();
      const duration = 320 + 160 * Math.abs(target - from);
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / duration);
        const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        apply(from + (target - from) * eased);
        if (t < 1) animRef.current.raf = requestAnimationFrame(step);
        else { animRef.current.raf = null; animRef.current.snapping = false; }
      };
      animRef.current.raf = requestAnimationFrame(step);
    }, 200);
  };
  const onScroll = (prevTop: number, nextTop: number) => {
    if (animRef.current.timer) { clearTimeout(animRef.current.timer); animRef.current.timer = null; }
    // 寄せている途中でスクロールしたら、寄せをやめて今の位置から追随に戻る
    if (animRef.current.snapping) {
      if (animRef.current.raf) cancelAnimationFrame(animRef.current.raf);
      animRef.current.raf = null;
      animRef.current.snapping = false;
      targetRef.current = progressRef.current;
    }
    targetRef.current = navProgressOnScroll(prevTop, nextTop, targetRef.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) drawProgress(targetRef.current);
    else follow();
    scheduleSnap(nextTop);
  };
  return { apply, cancel, onScroll };
}
