import { describe, expect, it } from "vitest";
import { canAddKeywordRule, effectiveConditionSets } from "./filterEditor";
import type { TextRule } from "./filterMatch";

const rule = (keyword: string): TextRule => ({ field: "subject", mode: "contains", keyword });

describe("canAddKeywordRule", () => {
  it("前の入力欄が空なら追加できない", () => {
    expect(canAddKeywordRule([])).toBe(false);
    expect(canAddKeywordRule([rule("")])).toBe(false);
    expect(canAddKeywordRule([rule("  ")])).toBe(false);
    expect(canAddKeywordRule([rule("請求"), rule("")])).toBe(false);
  });
  it("前の入力欄に入っていれば追加できる", () => {
    expect(canAddKeywordRule([rule("請求")])).toBe(true);
  });
});

describe("effectiveConditionSets", () => {
  const a = { textRules: [rule("a")] };
  const b = { textRules: [rule("b")] };
  it("新規のドラフトは末尾に足し、空なら足さない", () => {
    expect(effectiveConditionSets([a], b, null)).toEqual([a, b]);
    expect(effectiveConditionSets([a], {}, null)).toEqual([a]);
  });
  it("編集中のドラフトはその位置を置き換え、空なら外す", () => {
    expect(effectiveConditionSets([a], b, 0)).toEqual([b]);
    expect(effectiveConditionSets([a], {}, 0)).toEqual([]);
  });
});
