import { describe, it, expect } from "vitest";
import { momentumStep, MOMENTUM_MIN_SPEED, MOMENTUM_TAU_MS } from "./panMomentum";

describe("momentumStep", () => {
  it("時間がたつと遅くなる", () => {
    const r = momentumStep(1, -1, MOMENTUM_TAU_MS, false, false);
    expect(r.vx).toBeCloseTo(Math.exp(-1));
    expect(r.vy).toBeCloseTo(-Math.exp(-1));
    expect(r.moving).toBe(true);
  });
  it("端に着いた軸は止まり、両方止まれば終わる", () => {
    expect(momentumStep(1, 1, 16, true, false)).toMatchObject({ vx: 0, moving: true });
    expect(momentumStep(1, 1, 16, true, true).moving).toBe(false);
  });
  it("十分遅くなったら終わる（境界）", () => {
    expect(momentumStep(MOMENTUM_MIN_SPEED / 8, 0, 0, false, false).moving).toBe(false);
    expect(momentumStep(MOMENTUM_MIN_SPEED, 0, 0, false, false).moving).toBe(true);
  });
  it("時間が負でも速度は増えない", () => {
    expect(momentumStep(1, 0, -10, false, false).vx).toBe(1);
  });
});
