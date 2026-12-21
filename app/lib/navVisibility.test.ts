import { describe, expect, it } from "vitest";
import { COMPOSE_HEAD_TOGGLE_PX, NAV_HIDE_TRAVEL_PX, composeHeadOnScroll, navProgressOnScroll, navSnapTarget } from "./navVisibility";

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

describe("composeHeadOnScroll（作成画面で下へスクロールしたら差出人〜宛先の入力欄を隠す）", () => {
  const px = COMPOSE_HEAD_TOGGLE_PX;
  it("下へ境目を越えて動かしたら隠し、上へ境目を越えて戻したら出す", () => {
    expect(composeHeadOnScroll(0, px + 1, false)).toEqual({ hidden: true, anchor: px + 1 });
    expect(composeHeadOnScroll(300, 300 - px - 1, true)).toEqual({ hidden: false, anchor: 300 - px - 1 });
  });
  it("境目ちょうどまでの動きでは切り替えず、切り替えた位置も動かさない（少しずつ届く動きは積み重なって境目を越える）", () => {
    expect(composeHeadOnScroll(100, 100 + px, false)).toEqual({ hidden: false, anchor: 100 });
    expect(composeHeadOnScroll(100, 100 - px, true)).toEqual({ hidden: true, anchor: 100 });
    let s = { hidden: false, anchor: 50 };
    for (let top = 52; top <= 50 + px + 2; top += 2) s = composeHeadOnScroll(s.anchor, top, s.hidden);
    expect(s.hidden).toBe(true);
  });
  it("上端では隠していても出す", () => {
    expect(composeHeadOnScroll(5, 0, true)).toEqual({ hidden: false, anchor: 0 });
    expect(composeHeadOnScroll(5, -3, true)).toEqual({ hidden: false, anchor: 0 });
  });
});
