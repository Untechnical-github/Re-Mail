import { describe, expect, it } from "vitest";
import { navHiddenOnScroll } from "./navVisibility";

describe("navHiddenOnScroll（スマホで下へスクロールしたらナビバーを隠す）", () => {
  it("下へ進んだら隠し、上へ戻したら出す", () => {
    expect(navHiddenOnScroll(100, 140, false)).toBe(true);
    expect(navHiddenOnScroll(140, 100, true)).toBe(false);
  });
  it("小さい動きでは変えず、上端付近では常に出す", () => {
    expect(navHiddenOnScroll(100, 104, true)).toBe(true);
    expect(navHiddenOnScroll(100, 96, false)).toBe(false);
    expect(navHiddenOnScroll(100, 10, true)).toBe(false);
  });
  it("トークの逆向きスクロール（負の scrollTop）でも、新しいほうへ進んだら隠す", () => {
    expect(navHiddenOnScroll(-400, -300, false)).toBe(true);
    expect(navHiddenOnScroll(-300, -400, true)).toBe(false);
  });
});
