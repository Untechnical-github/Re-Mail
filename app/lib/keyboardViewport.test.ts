import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ANCESTOR_MAX_DEPTH, BROWSER_EDGE_ZONE, KEYBOARD_MIN_HEIGHT, REVEAL_GRACE_MS, canScrollBox, canScrollToward, containsOverscroll, isBrowserEdgeSwipe, isLockedBox, keyboardViewOf } from "./keyboardViewport";

const read = (path: string) => readFileSync(path, "utf8");
const m = (height: number, extra: Partial<{ layoutHeight: number; offsetTop: number; scale: number }> = {}) =>
  ({ layoutHeight: 800, height, offsetTop: 0, scale: 1, ...extra });

describe("キーボードが出ているかの判定（keyboardViewOf）", () => {
  it("見えている範囲が KEYBOARD_MIN_HEIGHT 以上低いときだけ出ているとみなす（境界値）", () => {
    expect(keyboardViewOf(m(800))).toEqual({ open: false });
    expect(keyboardViewOf(m(800 - KEYBOARD_MIN_HEIGHT + 1))).toEqual({ open: false });
    expect(keyboardViewOf(m(800 - KEYBOARD_MIN_HEIGHT))).toEqual({ open: true, top: 0, height: 800 - KEYBOARD_MIN_HEIGHT });
    expect(keyboardViewOf(m(450, { offsetTop: 120.4 }))).toEqual({ open: true, top: 120, height: 450 });
  });

  it("拡大中・おかしな値・高さ0は出ていないとみなす", () => {
    expect(keyboardViewOf(m(400, { scale: 1.5 }))).toEqual({ open: false });
    expect(keyboardViewOf(m(400, { scale: 1.009 }))).toEqual({ open: true, top: 0, height: 400 });
    expect(keyboardViewOf(m(0))).toEqual({ open: false });
    expect(keyboardViewOf(m(Number.NaN))).toEqual({ open: false });
    expect(keyboardViewOf(m(400, { offsetTop: -1 }))).toEqual({ open: false });
    expect(keyboardViewOf(m(400, { layoutHeight: Number.POSITIVE_INFINITY }))).toEqual({ open: false });
    expect(keyboardViewOf(m(400, { scale: Number.NaN }))).toEqual({ open: false });
  });
});

describe("スクロールできる枠・させない枠", () => {
  const box = (o: Partial<Parameters<typeof canScrollBox>[0]>) =>
    ({ overflowX: "visible", overflowY: "visible", scrollWidth: 100, clientWidth: 100, scrollHeight: 100, clientHeight: 100, ...o });
  it("overflow が auto／scroll で中身が1pxより多くはみ出しているときだけスクロールできる", () => {
    expect(canScrollBox(box({ overflowY: "auto", scrollHeight: 102 }))).toBe(true);
    expect(canScrollBox(box({ overflowY: "auto", scrollHeight: 101 }))).toBe(false);
    expect(canScrollBox(box({ overflowY: "scroll", scrollHeight: 300 }))).toBe(true);
    expect(canScrollBox(box({ overflowY: "hidden", scrollHeight: 300 }))).toBe(false);
    expect(canScrollBox(box({ overflowX: "auto", scrollWidth: 102 }))).toBe(true);
    expect(canScrollBox(box({ overflowX: "clip", scrollWidth: 300 }))).toBe(false);
  });
  it("hidden／clip の枠はスクロールさせない", () => {
    expect(isLockedBox("hidden")).toBe(true);
    expect(isLockedBox("clip")).toBe(true);
    expect(isLockedBox("auto")).toBe(false);
    expect(isLockedBox("visible")).toBe(false);
  });
  it("上へたどる要素の数には上限がある", () => {
    expect(ANCESTOR_MAX_DEPTH).toBeGreaterThan(0);
    expect(ANCESTOR_MAX_DEPTH).toBeLessThanOrEqual(64);
  });
});

describe("指の動きの向きに枠がまだ動けるか（2026-12-23 00:46 本人指示）", () => {
  const box = { overflowX: "hidden", overflowY: "auto", scrollWidth: 300, clientWidth: 300, scrollHeight: 1000, clientHeight: 400, scrollTop: 0, scrollLeft: 0 };
  it("上端では指を下へ動かしても動けず、上へは動ける", () => {
    expect(canScrollToward(box, 0, 5)).toBe(false);
    expect(canScrollToward(box, 0, -5)).toBe(true);
  });
  it("下端（scrollHeight − clientHeight − 1 以上）では指を上へ動かしても動けない（境界値）", () => {
    expect(canScrollToward({ ...box, scrollTop: 599 }, 0, -5)).toBe(false);
    expect(canScrollToward({ ...box, scrollTop: 598.5 }, 0, -5)).toBe(true);
    expect(canScrollToward({ ...box, scrollTop: 599 }, 0, 5)).toBe(true);
  });
  it("縦横は動きの大きいほうで決め、スクロールしない向きは動けない", () => {
    expect(canScrollToward({ ...box, scrollTop: 100 }, 6, 5)).toBe(false);
    expect(canScrollToward({ ...box, scrollTop: 100 }, 5, 5)).toBe(true);
    const wide = { ...box, overflowX: "auto", scrollWidth: 600, scrollLeft: 0 };
    expect(canScrollToward(wide, 5, 0)).toBe(false);
    expect(canScrollToward(wide, -5, 0)).toBe(true);
    expect(canScrollToward({ ...wide, scrollLeft: 299 }, -5, 0)).toBe(false);
  });
  it("動いていない・おかしな値のときは止めない", () => {
    expect(canScrollToward(box, 0, 0)).toBe(true);
    expect(canScrollToward(box, Number.NaN, 5)).toBe(true);
  });
  it("overscroll-behavior が contain／none の枠は外へ伝えない", () => {
    expect(containsOverscroll("contain")).toBe(true);
    expect(containsOverscroll("none")).toBe(true);
    expect(containsOverscroll("auto")).toBe(false);
  });
  it("ブラウザがフォーカスした欄を見せるのを待つ時間は1秒未満", () => {
    expect(REVEAL_GRACE_MS).toBeGreaterThan(0);
    expect(REVEAL_GRACE_MS).toBeLessThan(1000);
  });
});

describe("画面の端からのブラウザの戻る・進むスワイプは止めない（2026-12-23 16:18 本人報告）", () => {
  const W = 390;
  it("左端から右へ＝戻る（端の幅の境界値）", () => {
    expect(isBrowserEdgeSwipe(0, W, 10, 2)).toBe(true);
    expect(isBrowserEdgeSwipe(BROWSER_EDGE_ZONE - 0.5, W, 10, 2)).toBe(true);
    expect(isBrowserEdgeSwipe(BROWSER_EDGE_ZONE, W, 10, 2)).toBe(false);
  });
  it("右端から左へ＝進む（端の幅の境界値）", () => {
    expect(isBrowserEdgeSwipe(W - 1, W, -10, 2)).toBe(true);
    expect(isBrowserEdgeSwipe(W - BROWSER_EDGE_ZONE + 0.5, W, -10, 2)).toBe(true);
    expect(isBrowserEdgeSwipe(W - BROWSER_EDGE_ZONE, W, -10, 2)).toBe(false);
  });
  it("端から内向きでない横の動き・縦の動き（縦横同じも含む）・動いていないときは止める処理のまま", () => {
    expect(isBrowserEdgeSwipe(5, W, -10, 0)).toBe(false);
    expect(isBrowserEdgeSwipe(W - 5, W, 10, 0)).toBe(false);
    expect(isBrowserEdgeSwipe(5, W, 3, 10)).toBe(false);
    expect(isBrowserEdgeSwipe(5, W, 5, 5)).toBe(false);
    expect(isBrowserEdgeSwipe(5, W, 0, 0)).toBe(false);
    expect(isBrowserEdgeSwipe(W / 2, W, 10, 0)).toBe(false);
  });
  it("おかしな値のときは端のスワイプとみなさない", () => {
    expect(isBrowserEdgeSwipe(Number.NaN, W, 10, 0)).toBe(false);
    expect(isBrowserEdgeSwipe(5, W, Number.POSITIVE_INFINITY, 0)).toBe(false);
  });
  it("フックは指の動きを止める前に端のスワイプかを確かめる", () => {
    const src = read("app/hooks/useKeyboardViewport.ts");
    const edge = src.indexOf("isBrowserEdgeSwipe(drag.startX");
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(src.indexOf("if (!movable) e.preventDefault()"));
  });
});

describe("キーボードが出ている間は本体を見えている範囲に合わせる（2026-12-23 本人指示）", () => {
  it("HomePage の本体に付け、出ている間は fixed で見えている範囲の上端・高さに置き、閉じたら戻す", () => {
    expect(read("app/HomePage.tsx")).toContain("useKeyboardViewport(rootRef);");
    const hook = read("app/hooks/useKeyboardViewport.ts");
    expect(hook).toContain('root.style.position = "fixed";');
    expect(hook).toContain("root.style.top = `${next.top}px`;");
    expect(hook).toContain("root.style.height = `${next.height}px`;");
    expect(hook).toContain("window.scrollTo(0, 0)");
    expect(hook).toContain('vv.addEventListener("resize", onResize);');
    expect(hook).toContain('vv.addEventListener("scroll", schedule);');
  });
  it("スクロールさせない枠がフォーカスで動いたら戻し、スクロールできる枠の外は指で動かさない", () => {
    const hook = read("app/hooks/useKeyboardViewport.ts");
    expect(hook).toContain("if (isLockedBox(getComputedStyle(el).overflowY)) el.scrollTop = 0;");
    expect(hook).toContain('document.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });');
    expect(hook).toContain("if (!movable) e.preventDefault();");
    expect(hook).toContain("if (containsOverscroll(s.overscrollBehaviorX) && containsOverscroll(s.overscrollBehaviorY)) { d.free = true; break; }");
    expect(hook).not.toContain("blockDrag = false"); // 入力欄・件名などの欄の中も素通しにしない
    const editor = read("app/lib/composeEditor.ts");
    expect(editor).toContain('doc.documentElement.style.overscrollBehavior = "contain";');
    expect(editor).toContain('doc.addEventListener("touchmove", onTouchMove, { passive: false });');
    expect(editor).toContain("canScrollToward(");
    expect(read("app/globals.css")).toContain("html {\n  overscroll-behavior: none;\n}");
  });
  it("文書が動いたら、フォーカスが残っていても欄を見せる間を過ぎればすぐ 0 に戻し、指を離したときも戻す（2026-12-23 00:46 本人指示）", () => {
    const hook = read("app/hooks/useKeyboardViewport.ts");
    expect(hook).toContain("if (performance.now() < revealUntil) return;");
    expect(hook).toContain("const onTouchEnd = () => { drag = null; resetDocument(); schedule(); };");
    expect(hook).toContain("if (el === document) {\n        resetDocument();");
    expect(hook).not.toContain("!view.open && !isTypingTarget(active)");
  });
  it("出ている間は下部バー・下のセーフエリアの分の余白を取らない（入力欄をキーボードのすぐ上に置く）", () => {
    const css = read("app/globals.css");
    expect(css).toContain('[data-keyboard="1"] {\n  --rm-browser-bottom: calc(0px - env(safe-area-inset-bottom));');
    expect(read("app/components/Composer.tsx")).toContain("pb-[calc(0.5rem+env(safe-area-inset-bottom)+var(--rm-browser-bottom))]");
  });
});
