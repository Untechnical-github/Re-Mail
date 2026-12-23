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

// 枠の中身がスクロールを外（親の枠・画面）へ伝えないか（overscroll-behavior が contain／none）
export function containsOverscroll(overscrollY: string): boolean {
  return overscrollY === "contain" || overscrollY === "none";
}

export type BoxScrollPos = BoxScroll & { scrollTop: number; scrollLeft: number };

// 指が前回から (dx, dy) 動いたとき（正＝右・下へ）、この枠の中身がその向きにまだ動けるか（端に着いていれば外へ伝わるので動けないとみなす）。
// 縦横は動きの大きいほうで決め、動いていないときは動けるとみなす（止めない）
export function canScrollToward(b: BoxScrollPos, dx: number, dy: number): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return true;
  const scrolls = (v: string) => v === "auto" || v === "scroll";
  if (Math.abs(dy) >= Math.abs(dx)) {
    if (!scrolls(b.overflowY)) return false;
    // 指を下へ動かすと中身は上（scrollTop が減る向き）へ戻る
    return dy > 0 ? b.scrollTop > 0 : b.scrollTop < b.scrollHeight - b.clientHeight - 1;
  }
  if (!scrolls(b.overflowX)) return false;
  return dx > 0 ? b.scrollLeft > 0 : b.scrollLeft < b.scrollWidth - b.clientWidth - 1;
}

// ブラウザ（Safari）の端からの戻る・進むスワイプが始まる、画面の左右の端の幅（px）。
// 指の動きを止める処理（hooks/useKeyboardViewport.ts）が止めると、スクロールできない画面（中身の短い設定の画面など）で戻るスワイプが効かなくなる（2026-12-23 16:18 本人報告）
export const BROWSER_EDGE_ZONE = 32;

// 画面の端から始めた、ブラウザの戻る・進むスワイプの動きか（startX は指を置いた位置、dx・dy は置いた所からの動き。
// 左端から右へ＝戻る、右端から左へ＝進む。横の動きが縦より大きいときだけ。縦の動きは止める処理のまま）
export function isBrowserEdgeSwipe(startX: number, viewportWidth: number, dx: number, dy: number): boolean {
  if (![startX, viewportWidth, dx, dy].every(Number.isFinite) || Math.abs(dx) <= Math.abs(dy)) return false;
  if (dx > 0) return startX < BROWSER_EDGE_ZONE;
  return startX > viewportWidth - BROWSER_EDGE_ZONE;
}

// キーボードが出る・閉じる・欄にフォーカスした直後に、ブラウザがフォーカスした欄を見せるため文書を動かすのを待つ時間（ms）。
// これを過ぎて文書が動いていたら 0 に戻す（入力欄の位置がずれたまま残らない）
export const REVEAL_GRACE_MS = 700;
