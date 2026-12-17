import { describe, expect, it } from "vitest";
import { clampDragOffset, dragRowShift, dragTargetIndex } from "./sortableDrag";

describe("dragTargetIndex", () => {
  // 高さの違う行：中心 25 / 100 / 175 / 300
  const mids = [25, 100, 175, 300];
  it("中心を越えていない間は元の位置", () => {
    expect(dragTargetIndex(mids, 1, 100)).toBe(1);
    expect(dragTargetIndex(mids, 1, 170)).toBe(1);
  });
  it("下の行の中心を越えたらその先へ", () => {
    expect(dragTargetIndex(mids, 1, 176)).toBe(2);
    expect(dragTargetIndex(mids, 1, 1000)).toBe(3);
  });
  it("上の行の中心を越えたらその前へ", () => {
    expect(dragTargetIndex(mids, 2, 99)).toBe(1);
    expect(dragTargetIndex(mids, 2, -1000)).toBe(0);
  });
});

describe("dragRowShift", () => {
  it("掴んだ行は指の移動量そのまま", () => {
    expect(dragRowShift(1, 1, 3, 123, 80)).toBe(123);
  });
  it("下へ動かすと間の行が掴んだ行の高さ分だけ上がる", () => {
    expect(dragRowShift(2, 1, 3, 150, 80)).toBe(-80);
    expect(dragRowShift(3, 1, 3, 150, 80)).toBe(-80);
    expect(dragRowShift(4, 1, 3, 150, 80)).toBe(0);
    expect(dragRowShift(0, 1, 3, 150, 80)).toBe(0);
  });
  it("上へ動かすと間の行が掴んだ行の高さ分だけ下がる", () => {
    expect(dragRowShift(1, 3, 1, -150, 80)).toBe(80);
    expect(dragRowShift(2, 3, 1, -150, 80)).toBe(80);
    expect(dragRowShift(0, 3, 1, -150, 80)).toBe(0);
  });
  it("行き先が元の位置ならほかの行は動かない", () => {
    expect(dragRowShift(0, 1, 1, 10, 80)).toBe(0);
    expect(dragRowShift(2, 1, 1, 10, 80)).toBe(0);
  });
});

describe("clampDragOffset", () => {
  it("一覧の上端・下端で止まる", () => {
    expect(clampDragOffset(-500, 100, 180, 0, 400)).toBe(-100);
    expect(clampDragOffset(500, 100, 180, 0, 400)).toBe(220);
    expect(clampDragOffset(50, 100, 180, 0, 400)).toBe(50);
  });
});
