import { describe, expect, it } from "vitest";
import { decodeScrollHide, effectiveScrollHide, encodeScrollHide, parseScrollHideValue, SCROLL_HIDE_STORAGE_KEYS } from "./scrollHide";

describe("scrollHide", () => {
  it("保存が無い・壊れた値は隠す、0 だけ隠さない", () => {
    expect(parseScrollHideValue(null)).toBe(true);
    expect(parseScrollHideValue(undefined)).toBe(true);
    expect(parseScrollHideValue("")).toBe(true);
    expect(parseScrollHideValue("x")).toBe(true);
    expect(parseScrollHideValue("1")).toBe(true);
    expect(parseScrollHideValue("0")).toBe(false);
  });
  it("符号化して戻せる", () => {
    const s = { tabBar: false, navBar: true, browserToolbar: false };
    expect(encodeScrollHide(s)).toBe("010");
    expect(decodeScrollHide("010")).toEqual(s);
    expect(decodeScrollHide("")).toEqual({ tabBar: true, navBar: true, browserToolbar: true });
  });
  it("ナビゲーションバーは新しいUIだけ、どれもスマホだけ", () => {
    const all = { tabBar: true, navBar: true, browserToolbar: true };
    expect(effectiveScrollHide(all, true, true)).toEqual({ tabBar: true, navBar: true, documentScroll: true });
    expect(effectiveScrollHide(all, false, true)).toEqual({ tabBar: true, navBar: false, documentScroll: true });
    expect(effectiveScrollHide(all, true, false)).toEqual({ tabBar: false, navBar: false, documentScroll: false });
    expect(effectiveScrollHide({ ...all, browserToolbar: false }, false, true).documentScroll).toBe(false);
  });
  it("保存キーは3つで重ならない", () => {
    expect(new Set(Object.values(SCROLL_HIDE_STORAGE_KEYS)).size).toBe(3);
  });
});
