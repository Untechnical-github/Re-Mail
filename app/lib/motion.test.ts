import { describe, expect, it } from "vitest";
import { prefersReducedMotion, smoothScrollBehavior } from "./motion";

describe("motion", () => {
  it("動きを減らす設定ならすぐ移る", () => {
    expect(smoothScrollBehavior(() => ({ matches: true }))).toBe("auto");
    expect(prefersReducedMotion(() => ({ matches: true }))).toBe(true);
  });
  it("設定が無ければなめらかに移る", () => {
    expect(smoothScrollBehavior(() => ({ matches: false }))).toBe("smooth");
  });
  it("matchMedia が無い環境では減らさない扱い", () => {
    expect(prefersReducedMotion(undefined)).toBe(false);
  });
});
