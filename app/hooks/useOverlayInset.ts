"use client";

// 画面の枠に浮かせたバー（上：ヘッダー・タブバー・帯、下：フッター・入力欄）の高さを測り、
// 枠（バーの親要素）に CSS 変数（--rm-inset-top／--rm-inset-bottom）として入れる（2026-12-22 本人指示。X と同じ形）。
// スクロールは画面の中の枠に閉じ込め、枠はこの分だけ上下に余白を取るので、中身はバーの裏に潜り込む。
// バーをスクロールで隠す・出すのは transform だけ（useNavProgress）で、ここで測り直すのはバーの中身が変わって高さが変わったときだけ
// （スクロールの途中でレイアウトを計算し直さない）。transform は offsetHeight に効かないので、隠している途中でも測った値は変わらない。
// 返すのは callback ref（バーを出し直すたびに付け直し、外したら変数も消す）
import { useCallback, useRef } from "react";

export type OverlayInsetName = "--rm-inset-top" | "--rm-inset-bottom";

export function useOverlayInset(name: OverlayInsetName): (el: HTMLElement | null) => void {
  const stopRef = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLElement | null) => {
    stopRef.current?.();
    stopRef.current = null;
    const host = el?.parentElement;
    if (!el || !host) return;
    const put = () => host.style.setProperty(name, `${el.offsetHeight}px`);
    put();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(put) : null;
    ro?.observe(el);
    stopRef.current = () => { ro?.disconnect(); host.style.removeProperty(name); };
  }, [name]);
}

// 画面の枠に入れた上のバーの高さ（px）。指で動かす並べ替えなどで、スクロールの端の判定をバーの下からにするのに使う
export function overlayInsetTopOf(el: Element): number {
  return parseFloat(getComputedStyle(el).getPropertyValue("--rm-inset-top")) || 0;
}

// 下のバー（フッター・入力欄）の高さ（px）。スクロールの下の端の判定をバーの上からにするのに使う
export function overlayInsetBottomOf(el: Element): number {
  return parseFloat(getComputedStyle(el).getPropertyValue("--rm-inset-bottom")) || 0;
}

// いま見えているスクロールの下の端（画面の y）。枠の下端から、下のバーの上端（枠の中のフッター・入力欄は --rm-inset-bottom、
// 枠の外に fixed で浮くナビバーは .rm-nav-bar の実際の位置。引っ込む途中も追う）と、Safari の下部バーの上（見えている表示領域の下端）を引いた小さいほう。
// 長押しドラッグ選択とタブ並べ替えの自動スクロールの下の端の判定に使う（2027-01-01 本人報告：ナビバーの裏が下の端になっていた）
export function visibleBottomOf(el: Element): number {
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  let bottom = Math.min(el.getBoundingClientRect().bottom - overlayInsetBottomOf(el), vv ? vv.offsetTop + vv.height : window.innerHeight);
  const nav = document.querySelector(".rm-nav-bar");
  if (nav) {
    const r = nav.getBoundingClientRect();
    if (r.width > 0 && r.top > 0) bottom = Math.min(bottom, r.top);
  }
  return bottom;
}
