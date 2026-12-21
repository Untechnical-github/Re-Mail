// トラックパッドの2本指の横スライドを、指の横スライドと同じ動きにする（2026-12-21 本人指示）。
// ブラウザは2本指スライドを wheel（中身をスクロールする向きの deltaX / deltaY）で知らせる。指を置いた位置（マウスポインターの位置）から
// 中身と同じ向きに指を動かしたとみなし、指の横スライドと同じ処理（axis の決め方・一覧の追随・離したときの判定）に流す。
// 指を離したことは知らせが無いので、wheel が WHEEL_SLIDE_END_MS 来なくなったら離したとみなす（慣性で続く分も指の移動に含める）
import { swipeAxis } from "./accountTabs";

/** wheel がこの間（ms）来なかったら、指を離したとみなす */
export const WHEEL_SLIDE_END_MS = 150;

/** 1回の2本指スライド。x / y は始めたときのポインター位置、dx / dy はそこからの指の移動量（指の横スライドと同じ向き：左へ動かすと負） */
export type WheelSlide = { x: number; y: number; dx: number; dy: number; axis: "x" | "y" | null };

/**
 * トラックパッドの2本指スライドとして扱う wheel か。
 * ピンチ（ctrl 付きで来る）・Shift＋ホイール（マウスのホイールで横へスクロールする操作）・行やページ単位で来るマウスのホイールは除く
 */
export function isTrackpadSlide(e: { ctrlKey: boolean; shiftKey: boolean; metaKey: boolean; deltaMode: number; deltaX: number; deltaY: number }): boolean {
  if (e.ctrlKey || e.shiftKey || e.metaKey || e.deltaMode !== 0) return false;
  return Number.isFinite(e.deltaX) && Number.isFinite(e.deltaY);
}

/** 新しい2本指スライドを始める（ポインターの位置から） */
export function startWheelSlide(x: number, y: number): WheelSlide {
  return { x, y, dx: 0, dy: 0, axis: null };
}

/** wheel を1回足す。横か縦かは指と同じ決め方（swipeAxis）で、一度決まったら変えない */
export function addWheel(s: WheelSlide, deltaX: number, deltaY: number): WheelSlide {
  const dx = s.dx - deltaX, dy = s.dy - deltaY;
  return { ...s, dx, dy, axis: s.axis ?? swipeAxis(dx, dy) };
}

/**
 * その wheel でブラウザの動作（戻る・進むのジェスチャー・横スクロール）を止めるか。
 * 横に決まったら止める。まだ決まっていない間も、横向きのほうが大きければ止める（ブラウザの戻るが先に始まらないように）。縦なら止めない（普通にスクロールする）
 */
export function blocksBrowser(s: WheelSlide, deltaX: number, deltaY: number): boolean {
  if (s.axis) return s.axis === "x";
  return Math.abs(deltaX) > Math.abs(deltaY);
}
