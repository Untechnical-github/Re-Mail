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
