import { describe, expect, it } from "vitest";
import { decodeScrollHide, effectiveScrollHide, encodeScrollHide, parseScrollHideValue, SCROLL_HIDE_DEFAULTS, SCROLL_HIDE_STORAGE_KEYS } from "./scrollHide";

describe("scrollHide", () => {
  it("保存が無い・壊れた値は隠す、0 だけ隠さない", () => {
    expect(parseScrollHideValue(null)).toBe(true);
    expect(parseScrollHideValue(undefined)).toBe(true);
    expect(parseScrollHideValue("")).toBe(true);
    expect(parseScrollHideValue("x")).toBe(true);
    expect(parseScrollHideValue("1")).toBe(true);
    expect(parseScrollHideValue("0")).toBe(false);
  });
  it("既定が隠さないもの（ホーム画面のヘッダー）は 1 だけ隠す", () => {
    expect(SCROLL_HIDE_DEFAULTS).toEqual({ tabBar: true, navBar: true, browserToolbar: true, homeHeader: false });
    expect(parseScrollHideValue(null, false)).toBe(false);
    expect(parseScrollHideValue(undefined, false)).toBe(false);
    expect(parseScrollHideValue("", false)).toBe(false);
    expect(parseScrollHideValue("x", false)).toBe(false);
    expect(parseScrollHideValue("0", false)).toBe(false);
    expect(parseScrollHideValue("1", false)).toBe(true);
  });
  it("符号化して戻せる", () => {
    const s = { tabBar: false, navBar: true, browserToolbar: false, homeHeader: true };
    expect(encodeScrollHide(s)).toBe("0101");
    expect(decodeScrollHide("0101")).toEqual(s);
    expect(decodeScrollHide("")).toEqual(SCROLL_HIDE_DEFAULTS);
    expect(decodeScrollHide("000")).toEqual({ tabBar: false, navBar: false, browserToolbar: false, homeHeader: false });
  });
  it("ナビゲーションバーは新しいUIだけ、どれもスマホだけ", () => {
    const all = { tabBar: true, navBar: true, browserToolbar: true, homeHeader: true };
    expect(effectiveScrollHide(all, true, true)).toEqual({ tabBar: true, navBar: true, homeHeader: true, documentScroll: true });
    expect(effectiveScrollHide(all, false, true)).toEqual({ tabBar: true, navBar: false, homeHeader: true, documentScroll: true });
    expect(effectiveScrollHide(all, true, false)).toEqual({ tabBar: false, navBar: false, homeHeader: false, documentScroll: false });
    expect(effectiveScrollHide({ ...all, browserToolbar: false }, false, true).documentScroll).toBe(false);
    // ホーム画面のヘッダーは貼り付けているとき（文書スクロール）だけ隠す
    expect(effectiveScrollHide({ ...all, browserToolbar: false }, true, true).homeHeader).toBe(false);
    expect(effectiveScrollHide({ ...all, homeHeader: false }, true, true).homeHeader).toBe(false);
  });
  it("保存キーは4つで重ならない", () => {
    expect(new Set(Object.values(SCROLL_HIDE_STORAGE_KEYS)).size).toBe(4);
  });
});
