import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ANCESTOR_MAX_DEPTH, KEYBOARD_MIN_HEIGHT, canScrollBox, isLockedBox, keyboardViewOf } from "./keyboardViewport";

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

describe("キーボードが出ている間は本体を見えている範囲に合わせる（2026-12-23 本人指示）", () => {
  it("HomePage の本体に付け、出ている間は fixed で見えている範囲の上端・高さに置き、閉じたら戻す", () => {
    expect(read("app/HomePage.tsx")).toContain("useKeyboardViewport(rootRef);");
    const hook = read("app/hooks/useKeyboardViewport.ts");
    expect(hook).toContain('root.style.position = "fixed";');
    expect(hook).toContain("root.style.top = `${next.top}px`;");
    expect(hook).toContain("root.style.height = `${next.height}px`;");
    expect(hook).toContain("window.scrollTo(0, 0)");
    expect(hook).toContain('vv.addEventListener("resize", schedule);');
    expect(hook).toContain('vv.addEventListener("scroll", schedule);');
  });
  it("スクロールさせない枠がフォーカスで動いたら戻し、スクロールできる枠の外は指で動かさない", () => {
    const hook = read("app/hooks/useKeyboardViewport.ts");
    expect(hook).toContain("if (isLockedBox(getComputedStyle(el).overflowY)) el.scrollTop = 0;");
    expect(hook).toContain('document.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });');
    expect(hook).toContain("if (blockDrag) e.preventDefault();");
    const editor = read("app/lib/composeEditor.ts");
    expect(editor).toContain('doc.documentElement.style.overscrollBehavior = "contain";');
    expect(editor).toContain('doc.addEventListener("touchmove", onTouchMove, { passive: false });');
  });
  it("出ている間は下部バー・下のセーフエリアの分の余白を取らない（入力欄をキーボードのすぐ上に置く）", () => {
    const css = read("app/globals.css");
    expect(css).toContain('[data-keyboard="1"] {\n  --rm-browser-bottom: calc(0px - env(safe-area-inset-bottom));');
    expect(read("app/components/Composer.tsx")).toContain("pb-[calc(0.5rem+env(safe-area-inset-bottom)+var(--rm-browser-bottom))]");
  });
});
