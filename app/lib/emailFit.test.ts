import { describe, it, expect } from "vitest";
import { naturalContentWidth, fitScaleFor } from "./emailFit";

describe("naturalContentWidth（HTMLメールの自然な幅）", () => {
  it("子の右端＋右の余白が scrollWidth より大きければそれを採る（右が見切れない）", () => {
    expect(naturalContentWidth({ bodyScrollWidth: 816, rootScrollWidth: 400, maxChildRight: 816, bodyPaddingRight: 16 })).toBe(832);
  });
  it("scrollWidth が最大ならそれを採る", () => {
    expect(naturalContentWidth({ bodyScrollWidth: 900, rootScrollWidth: 400, maxChildRight: 500, bodyPaddingRight: 16 })).toBe(900);
    expect(naturalContentWidth({ bodyScrollWidth: 300, rootScrollWidth: 950, maxChildRight: 0, bodyPaddingRight: 16 })).toBe(950);
  });
  it("子の右端が測れないとき（0）は余白を足さない", () => {
    expect(naturalContentWidth({ bodyScrollWidth: 360, rootScrollWidth: 360, maxChildRight: 0, bodyPaddingRight: 16 })).toBe(360);
  });
  it("小数は切り上げ、不正な値（NaN・負）は無視して最小 1", () => {
    expect(naturalContentWidth({ bodyScrollWidth: 360.2, rootScrollWidth: 0, maxChildRight: 0, bodyPaddingRight: 0 })).toBe(361);
    expect(naturalContentWidth({ bodyScrollWidth: NaN, rootScrollWidth: -5, maxChildRight: NaN, bodyPaddingRight: NaN })).toBe(1);
  });
});

describe("fitScaleFor（開いた直後の倍率）", () => {
  it("全体の幅が枠に収まる倍率になる（自然な幅 × 倍率 ≦ 枠の幅）", () => {
    for (const [frame, natural] of [[360, 832], [390, 391], [360, 3000], [360, 360]] as const) {
      const s = fitScaleFor(frame, natural);
      expect(natural * s).toBeLessThanOrEqual(frame + 1e-9);
    }
  });
  it("枠より狭い本文は拡大しない（1）", () => {
    expect(fitScaleFor(600, 300)).toBe(1);
  });
  it("極端に広い本文でも 0.01 を下回らない", () => {
    expect(fitScaleFor(360, 1e7)).toBe(0.01);
  });
  it("枠の幅が測れないときは 1", () => {
    expect(fitScaleFor(0, 800)).toBe(1);
  });
});
