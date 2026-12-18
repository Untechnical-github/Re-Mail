import { describe, expect, it } from "vitest";
import { parseUiVariant, UI_VARIANT_CHOICES } from "./uiVariant";

describe("parseUiVariant", () => {
  it("保存した値をそのまま読む", () => {
    expect(parseUiVariant("original")).toBe("original");
    expect(parseUiVariant("new")).toBe("new");
  });
  it("保存が無い・壊れた値は新しいUI", () => {
    expect(parseUiVariant(null)).toBe("new");
    expect(parseUiVariant(undefined)).toBe("new");
    expect(parseUiVariant("")).toBe("new");
    expect(parseUiVariant("unknown")).toBe("new");
  });
  it("選択肢はもともとのUIと新しいUI", () => {
    expect(UI_VARIANT_CHOICES.map(c => c.value)).toEqual(["original", "new"]);
  });
});
