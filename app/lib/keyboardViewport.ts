// スマホのキーボード（README §14.1「スクロールの仕組み」。2026-12-23 本人指示）。
// iOS Safari はキーボードが出ても本体（100lvh）の大きさを変えず、見えている範囲（visualViewport）だけが縮む。
// そのままだと入力欄は本体の下端（下部バーの分も上げた位置）に残ってキーボードとの間が大きく空き、
// 閉じたあとも押し上げられた枠が戻らず入力欄の下に空白が残る。キーボードが出ている間は本体を見えている範囲に合わせる（hooks/useKeyboardViewport.ts）

// 見えている範囲が画面の高さよりこれだけ以上低いとき、キーボードが出ているとみなす（ツールバーの伸び縮み・丸めの差は拾わない）
export const KEYBOARD_MIN_HEIGHT = 120;
// 指を動かした所からスクロールできる枠を探すとき・フォーカスした欄の外側の枠を戻すときに、上へたどる要素の数の上限
export const ANCESTOR_MAX_DEPTH = 64;

export type ViewportMetrics = {
  layoutHeight: number; // 文書の表示領域の高さ（documentElement.clientHeight。キーボードでは変わらない）
  height: number; // visualViewport.height
  offsetTop: number; // visualViewport.offsetTop
  scale: number; // visualViewport.scale（2本指で拡大しているときはキーボードとみなさない）
};

export type KeyboardView = { open: false } | { open: true; top: number; height: number };

export function keyboardViewOf(m: ViewportMetrics): KeyboardView {
  const ok = (n: number) => Number.isFinite(n) && n >= 0;
  if (!ok(m.layoutHeight) || !ok(m.height) || !ok(m.offsetTop) || !Number.isFinite(m.scale)) return { open: false };
  if (m.height <= 0 || Math.abs(m.scale - 1) > 0.01) return { open: false };
  if (m.layoutHeight - m.height < KEYBOARD_MIN_HEIGHT) return { open: false };
  return { open: true, top: Math.round(m.offsetTop), height: Math.round(m.height) };
}

export type BoxScroll = {
  overflowX: string; overflowY: string;
  scrollWidth: number; clientWidth: number;
  scrollHeight: number; clientHeight: number;
};

// 指で動かしてスクロールできる枠か（overflow が auto／scroll で、中身がはみ出している）
export function canScrollBox(b: BoxScroll): boolean {
  const scrolls = (v: string) => v === "auto" || v === "scroll";
  return (scrolls(b.overflowY) && b.scrollHeight > b.clientHeight + 1)
    || (scrolls(b.overflowX) && b.scrollWidth > b.clientWidth + 1);
}

// スクロールさせない枠（overflow: hidden／clip）か。ブラウザがフォーカスの位置合わせで動かしても 0 に戻す
export function isLockedBox(overflowY: string): boolean {
  return overflowY === "hidden" || overflowY === "clip";
}
