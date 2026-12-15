import { describe, it, expect } from "vitest";
import { nextControlsState, INITIAL_CONTROLS_STATE, SWITCH_DELTA_PX, SHOW_AT_TOP_PX, type ControlsState } from "./searchControls";

const run = (tops: number[], busy = false, from: ControlsState = INITIAL_CONTROLS_STATE) =>
  tops.reduce((st, t) => nextControlsState(st, t, busy), from);

describe("nextControlsState（検索の項目を隠す／出す）", () => {
  it("下へスクロールしたら隠す", () => {
    expect(run([100, 200]).hidden).toBe(true);
  });
  it("速いスクロール（1回の動きが大きい）でも隠れる", () => {
    expect(run([900]).hidden).toBe(true);
  });
  it("ゆっくりしたスクロール（1回2px）でも、積もって隠れる", () => {
    const tops = Array.from({ length: 40 }, (_, i) => SHOW_AT_TOP_PX + 2 + i * 2);
    expect(run(tops).hidden).toBe(true);
  });
  it("上へスクロールしたら出す", () => {
    expect(run([300, 400, 380]).hidden).toBe(false);
    expect(run([300, 400, 380, 370]).hidden).toBe(false);
  });
  it("先頭付近・先頭では必ず出す", () => {
    expect(run([300, 400, SHOW_AT_TOP_PX]).hidden).toBe(false);
    expect(run([300, 400, 0]).hidden).toBe(false);
  });
  it("先頭付近では隠さない（境界）", () => {
    expect(run([SHOW_AT_TOP_PX]).hidden).toBe(false);
    expect(run([SHOW_AT_TOP_PX + SWITCH_DELTA_PX + 1], false, { hidden: false, anchor: SHOW_AT_TOP_PX }).hidden).toBe(true);
  });
  it("小さな動きでは切り替えない（境界）", () => {
    const base: ControlsState = { hidden: false, anchor: 200 };
    expect(nextControlsState(base, 200 + SWITCH_DELTA_PX, false).hidden).toBe(false);
    expect(nextControlsState(base, 200 + SWITCH_DELTA_PX + 1, false).hidden).toBe(true);
    const hid: ControlsState = { hidden: true, anchor: 200 };
    expect(nextControlsState(hid, 200 - SWITCH_DELTA_PX, false).hidden).toBe(true);
    expect(nextControlsState(hid, 200 - SWITCH_DELTA_PX - 1, false).hidden).toBe(false);
  });
  it("隠れているあいだ、さらに下へ動いても隠れたまま", () => {
    expect(run([300, 400, 500, 900]).hidden).toBe(true);
  });
  it("展開中・操作中は隠さず、隠れていても出す", () => {
    expect(run([300, 400], true).hidden).toBe(false);
    expect(nextControlsState({ hidden: true, anchor: 300 }, 500, true).hidden).toBe(false);
  });
  it("負のスクロール位置（バウンス）は 0 として扱い、出す", () => {
    expect(nextControlsState({ hidden: true, anchor: 100 }, -20, false)).toEqual({ hidden: false, anchor: 0 });
  });
});
