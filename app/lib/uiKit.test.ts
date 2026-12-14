import { describe, it, expect } from "vitest";
import { ariaChecked, moveIndex, isNavKey, badgeLabel, BADGE_MAX, filterOptions, MAX_OPTION_SEARCH } from "./uiKit";

describe("ariaChecked", () => {
  it("3つの状態と真偽を aria-checked にする", () => {
    expect(ariaChecked("all")).toBe(true);
    expect(ariaChecked("some")).toBe("mixed");
    expect(ariaChecked("none")).toBe(false);
    expect(ariaChecked(true)).toBe(true);
    expect(ariaChecked(false)).toBe(false);
  });
});

describe("isNavKey", () => {
  it("矢印・Home・End だけ", () => {
    expect(["ArrowDown", "ArrowUp", "Home", "End"].every(isNavKey)).toBe(true);
    expect(isNavKey("Enter")).toBe(false);
    expect(isNavKey("ArrowLeft")).toBe(false);
  });
});

describe("moveIndex", () => {
  const items = [{}, { disabled: true }, {}, {}];
  it("下・上へ1つずつ動き、使えない項目は飛ばす", () => {
    expect(moveIndex(items, 0, "ArrowDown")).toBe(2);
    expect(moveIndex(items, 2, "ArrowUp")).toBe(0);
  });
  it("端では反対の端へ回る", () => {
    expect(moveIndex(items, 3, "ArrowDown")).toBe(0);
    expect(moveIndex(items, 0, "ArrowUp")).toBe(3);
  });
  it("まだ選んでいないときは、下向きは最初・上向きは最後", () => {
    expect(moveIndex(items, -1, "ArrowDown")).toBe(0);
    expect(moveIndex(items, -1, "ArrowUp")).toBe(3);
    expect(moveIndex(items, 99, "ArrowDown")).toBe(0);
  });
  it("Home・End は使える項目の最初・最後", () => {
    const edge = [{ disabled: true }, {}, {}, { disabled: true }];
    expect(moveIndex(edge, 2, "Home")).toBe(1);
    expect(moveIndex(edge, 1, "End")).toBe(2);
  });
  it("項目が無い・全部使えないときは -1", () => {
    expect(moveIndex([], 0, "ArrowDown")).toBe(-1);
    expect(moveIndex([{ disabled: true }, { disabled: true }], 0, "ArrowDown")).toBe(-1);
    expect(moveIndex([{ disabled: true }], -1, "End")).toBe(-1);
  });
  it("使える項目が1つだけなら、そこにとどまる", () => {
    expect(moveIndex([{ disabled: true }, {}], 1, "ArrowDown")).toBe(1);
    expect(moveIndex([{ disabled: true }, {}], 1, "ArrowUp")).toBe(1);
  });
});

describe("badgeLabel", () => {
  it("0 以下・数でないときは出さない", () => {
    expect(badgeLabel(0)).toBe("");
    expect(badgeLabel(-3)).toBe("");
    expect(badgeLabel(Number.NaN)).toBe("");
    expect(badgeLabel(Number.POSITIVE_INFINITY)).toBe("");
  });
  it("上限までは数、超えたら「上限+」（境界）", () => {
    expect(badgeLabel(1)).toBe("1");
    expect(badgeLabel(BADGE_MAX)).toBe("99");
    expect(badgeLabel(BADGE_MAX + 1)).toBe("99+");
    expect(badgeLabel(12, 9)).toBe("9+");
    expect(badgeLabel(2.7)).toBe("2");
  });
});

describe("filterOptions", () => {
  const opts = [{ text: "日本語" }, { text: "English (US)" }, { text: "Français" }, {}];
  it("空・空白だけなら全部", () => {
    expect(filterOptions(opts, "")).toHaveLength(4);
    expect(filterOptions(opts, "   ")).toHaveLength(4);
  });
  it("大文字小文字と前後の空白を無視して含むものだけ", () => {
    expect(filterOptions(opts, " english ")).toEqual([{ text: "English (US)" }]);
    expect(filterOptions(opts, "語")).toEqual([{ text: "日本語" }]);
    expect(filterOptions(opts, "zzz")).toEqual([]);
  });
  it("入力は上限で切る", () => {
    const long = [{ text: "a".repeat(MAX_OPTION_SEARCH) }];
    expect(filterOptions(long, "a".repeat(MAX_OPTION_SEARCH + 40))).toHaveLength(1);
  });
});
