import { describe, expect, it } from "vitest";
import { canAddKeywordRule } from "./filterEditor";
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

