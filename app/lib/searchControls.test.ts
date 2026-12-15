import { describe, it, expect } from "vitest";
import { nextControlsHidden, HIDE_DELTA_PX, HIDE_MIN_TOP_PX, COLLAPSE_ROOM_PX, SHOW_DELTA_PX } from "./searchControls";

const tall = 2000, view = 400;
const s = (top: number, lastTop: number, scrollHeight = tall) => ({ top, lastTop, scrollHeight, clientHeight: view });

describe("nextControlsHidden", () => {
  it("下へスクロールしたら隠す", () => {
    expect(nextControlsHidden(false, s(200, 150), false)).toBe(true);
  });
  it("上へスクロールしたら出す", () => {
    expect(nextControlsHidden(true, s(150, 200), false)).toBe(false);
  });
  it("先頭に戻ったら出す", () => {
    expect(nextControlsHidden(true, s(0, 3), false)).toBe(false);
  });
  it("小さな動きでは切り替えない（境界）", () => {
    expect(nextControlsHidden(false, s(200, 200 - (HIDE_DELTA_PX - 1)), false)).toBe(false);
    expect(nextControlsHidden(false, s(200, 200 - HIDE_DELTA_PX), false)).toBe(true);
    expect(nextControlsHidden(true, s(200, 200 + SHOW_DELTA_PX - 1), false)).toBe(true);
    expect(nextControlsHidden(true, s(200, 200 + SHOW_DELTA_PX), false)).toBe(false);
  });
  it("先頭付近では隠さない（境界）", () => {
    expect(nextControlsHidden(false, s(HIDE_MIN_TOP_PX - 1, 0), false)).toBe(false);
    expect(nextControlsHidden(false, s(HIDE_MIN_TOP_PX + HIDE_DELTA_PX, HIDE_MIN_TOP_PX), false)).toBe(true);
  });
  it("動ける長さが足りないときは隠さない（出し入れの繰り返しを防ぐ）", () => {
    expect(nextControlsHidden(false, s(200, 100, view + COLLAPSE_ROOM_PX), false)).toBe(false);
    expect(nextControlsHidden(false, s(200, 100, view + COLLAPSE_ROOM_PX + 1), false)).toBe(true);
  });
  it("展開中・操作中は隠さず、隠れていても出す", () => {
    expect(nextControlsHidden(false, s(200, 100), true)).toBe(false);
    expect(nextControlsHidden(true, s(300, 200), true)).toBe(false);
  });
  it("隠れているあいだ、さらに下へ動いても隠れたまま", () => {
    expect(nextControlsHidden(true, s(400, 300), false)).toBe(true);
  });
  it("負のスクロール位置（バウンス）は 0 として扱う", () => {
    expect(nextControlsHidden(true, s(-20, 100), false)).toBe(false);
    expect(nextControlsHidden(false, s(-20, 0), false)).toBe(false);
  });
});
