import { describe, expect, it } from "vitest";
import { NAV_HIDE_TRAVEL_PX, navProgressOnScroll, navSnapTarget } from "./navVisibility";

describe("navProgressOnScroll（スマホでスクロールに追随してナビバー・タブバーを引っ込める）", () => {
  it("下へ進んだ分だけ少しずつ引っ込み、上へ戻した分だけ出てくる", () => {
    const half = NAV_HIDE_TRAVEL_PX / 2;
    expect(navProgressOnScroll(100, 100 + half, 0)).toBeCloseTo(0.5);
    expect(navProgressOnScroll(100 + half, 100, 0.5)).toBeCloseTo(0);
    expect(navProgressOnScroll(100, 110, 0.2)).toBeCloseTo(0.2 + 10 / NAV_HIDE_TRAVEL_PX);
  });
  it("0〜1 の範囲に収まり、上端では常に出る", () => {
    expect(navProgressOnScroll(100, 500, 0)).toBe(1);
    expect(navProgressOnScroll(500, 100, 1)).toBe(0);
    expect(navProgressOnScroll(100, 0, 1)).toBe(0);
    expect(navProgressOnScroll(100, -20, 0.7)).toBe(0);
  });
});

describe("navSnapTarget（スクロールが止まったら近いほうへ寄せる）", () => {
  it("半分以上引っ込んでいたら隠し、半分未満なら出す", () => {
    expect(navSnapTarget(0.6, 200)).toBe(1);
    expect(navSnapTarget(0.4, 200)).toBe(0);
    expect(navSnapTarget(0, 200)).toBe(0);
    expect(navSnapTarget(1, 200)).toBe(1);
  });
  it("上端付近では常に出す", () => {
    expect(navSnapTarget(0.9, 10)).toBe(0);
  });
});
