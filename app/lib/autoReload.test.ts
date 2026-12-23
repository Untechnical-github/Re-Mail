import { describe, it, expect } from "vitest";
import { AUTO_RELOAD_DELAYS_MS, AUTO_RELOAD_MAX_HISTORY, AUTO_RELOAD_WINDOW_MS, pruneReloadHistory, reloadDelayMs } from "./autoReload";

describe("autoReload", () => {
  it("回数が増えるほど間隔が空き、上限で止まる", () => {
    expect(reloadDelayMs([])).toBe(0);
    expect(reloadDelayMs([1])).toBe(AUTO_RELOAD_DELAYS_MS[1]);
    expect(reloadDelayMs(new Array(AUTO_RELOAD_MAX_HISTORY).fill(1))).toBe(60000);
  });
  it("窓の外・未来・不正な記録は捨てる（境界）", () => {
    const now = 1_000_000_000;
    expect(pruneReloadHistory([now - AUTO_RELOAD_WINDOW_MS, now - AUTO_RELOAD_WINDOW_MS + 1, now, now + 1, "x", NaN], now)).toEqual([now - AUTO_RELOAD_WINDOW_MS + 1, now]);
    expect(pruneReloadHistory("bad", now)).toEqual([]);
  });
  it("記録は上限件数に切る", () => {
    const now = 1_000_000_000;
    expect(pruneReloadHistory(Array.from({ length: 50 }, (_, i) => now - i), now)).toHaveLength(AUTO_RELOAD_MAX_HISTORY);
  });
});
