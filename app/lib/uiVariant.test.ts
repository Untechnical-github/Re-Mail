import { describe, expect, it } from "vitest";
import { parseUiVariant } from "./uiVariant";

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
});
