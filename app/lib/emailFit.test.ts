import { describe, it, expect } from "vitest";
import { naturalContentWidth, fitScaleFor, refitScale } from "./emailFit";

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

describe("600px 前後の表組みメール（再現）", () => {
  const frame = 360;
  it("初期倍率で右端（子の右端＋右の余白）まで枠に収まる", () => {
    // 左の余白16px＋幅600pxの表 → 右端616、右の余白16px
    const natural = naturalContentWidth({ bodyScrollWidth: 616, rootScrollWidth: 360, maxChildRight: 616, bodyPaddingRight: 16 });
    expect(natural).toBe(632);
    expect(natural * fitScaleFor(frame, natural)).toBeLessThanOrEqual(frame + 1e-9);
  });
  it("画像の読み込み後に幅が広がったら、拡大前なら全体が収まる倍率に合わせ直す", () => {
    const first = fitScaleFor(frame, 360); // 読み込み前は枠いっぱい（1）
    expect(first).toBe(1);
    const next = fitScaleFor(frame, 700);
    expect(refitScale(1, first, next)).toBe(next);
    expect(700 * refitScale(1, first, next)).toBeLessThanOrEqual(frame + 1e-9);
  });
  it("拡大済みなら倍率を保つ（ただし全体が収まる倍率より小さくはしない）", () => {
    expect(refitScale(2, 0.5, 0.4)).toBe(2);
    expect(refitScale(0.6, 0.5, 0.7)).toBe(0.7);
  });
});
