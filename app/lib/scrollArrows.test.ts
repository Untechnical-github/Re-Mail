import { describe, expect, it } from "vitest";
import { scrollArrowSides, scrollArrowStep, scrollArrowsForPointer, SCROLL_ARROW_STEP_MAX, SCROLL_ARROW_STEP_MIN } from "./scrollArrows";

describe("scrollArrowSides", () => {
  it("見切れていなければどちらも出さない", () => {
    expect(scrollArrowSides(0, 300, 300)).toEqual({ left: false, right: false });
    expect(scrollArrowSides(0, 301, 300)).toEqual({ left: false, right: false });
  });
  it("左端にいるときは右だけ", () => {
    expect(scrollArrowSides(0, 302, 300)).toEqual({ left: false, right: true });
    expect(scrollArrowSides(1, 600, 300)).toEqual({ left: false, right: true });
  });
  it("途中なら両方", () => {
    expect(scrollArrowSides(1.5, 600, 300)).toEqual({ left: true, right: true });
    expect(scrollArrowSides(150, 600, 300)).toEqual({ left: true, right: true });
  });
  it("右端なら左だけ（小数の誤差は1pxまで右端とみなす）", () => {
    expect(scrollArrowSides(300, 600, 300)).toEqual({ left: true, right: false });
    expect(scrollArrowSides(299.5, 600, 300)).toEqual({ left: true, right: false });
    expect(scrollArrowSides(298.5, 600, 300)).toEqual({ left: true, right: true });
  });
  it("幅が分からないときは出さない", () => {
    expect(scrollArrowSides(0, 600, 0)).toEqual({ left: false, right: false });
    expect(scrollArrowSides(NaN, 600, 300)).toEqual({ left: false, right: false });
    expect(scrollArrowSides(0, Infinity, 300)).toEqual({ left: false, right: false });
  });
});

describe("scrollArrowStep", () => {
  it("見えている幅の半分", () => {
    expect(scrollArrowStep(400)).toBe(200);
    expect(scrollArrowStep(301)).toBe(151);
  });
  it("下限・上限で止める", () => {
    expect(scrollArrowStep(159)).toBe(SCROLL_ARROW_STEP_MIN);
    expect(scrollArrowStep(160)).toBe(80);
    expect(scrollArrowStep(640)).toBe(SCROLL_ARROW_STEP_MAX);
    expect(scrollArrowStep(2000)).toBe(SCROLL_ARROW_STEP_MAX);
  });
  it("幅が分からないときは下限", () => {
    expect(scrollArrowStep(0)).toBe(SCROLL_ARROW_STEP_MIN);
    expect(scrollArrowStep(NaN)).toBe(SCROLL_ARROW_STEP_MIN);
  });
});

describe("scrollArrowsForPointer", () => {
  const both = { left: true, right: true };
  it("左半分は左だけ・右半分は右だけ", () => {
    expect(scrollArrowsForPointer(both, 10, 0, 200)).toEqual({ left: true, right: false });
    expect(scrollArrowsForPointer(both, 150, 0, 200)).toEqual({ left: false, right: true });
    expect(scrollArrowsForPointer(both, 100, 0, 200)).toEqual({ left: false, right: true });
    expect(scrollArrowsForPointer(both, 99, 0, 200)).toEqual({ left: true, right: false });
  });
  it("見切れていない側は出さない・左端の位置を引く", () => {
    expect(scrollArrowsForPointer({ left: false, right: true }, 10, 0, 200)).toEqual({ left: false, right: false });
    expect(scrollArrowsForPointer(both, 350, 300, 200)).toEqual({ left: true, right: false });
  });
  it("カーソルが無い・不正なら出さない", () => {
    expect(scrollArrowsForPointer(both, null, 0, 200)).toEqual({ left: false, right: false });
    expect(scrollArrowsForPointer(both, 10, 0, 0)).toEqual({ left: false, right: false });
  });
});
