import { describe, it, expect, vi, afterEach } from "vitest";
import { normalizeUndoSeconds, openUndoWindow, undoSecondsLeft } from "./sendUndo";
import { sanitizeSyncedSettings } from "./syncedSettings";

afterEach(() => vi.useRealTimers());

describe("送信取り消し", () => {
  it("秒数：0・壊れた値はオフ、範囲（5〜30秒）の外は収める。共通設定として保存できる", () => {
    expect(normalizeUndoSeconds(undefined)).toBe(0);
    expect(normalizeUndoSeconds(0)).toBe(0);
    expect(normalizeUndoSeconds(-3)).toBe(0);
    expect(normalizeUndoSeconds("10")).toBe(0);
    expect(normalizeUndoSeconds(3)).toBe(5);
    expect(normalizeUndoSeconds(10)).toBe(10);
    expect(normalizeUndoSeconds(99)).toBe(30);
    expect(sanitizeSyncedSettings({ sendUndoSeconds: 10 }).sendUndoSeconds).toBe(10);
  });
  it("時間が来たら送る（それまでは送らない）", async () => {
    vi.useFakeTimers();
    const w = openUndoWindow(5, 0);
    let outcome: string | null = null;
    void w.done.then(o => { outcome = o; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(outcome).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe("send");
    // 送り始めたあとの取り消しは効かない
    expect(w.cancel()).toBe(false);
  });
  it("取り消したら送らず、時間が来ても送らない。二度目の取り消しは何もしない", async () => {
    vi.useFakeTimers();
    const w = openUndoWindow(10, 1000);
    expect(w.until).toBe(11000);
    expect(w.cancel()).toBe(true);
    expect(w.cancel()).toBe(false);
    await vi.advanceTimersByTimeAsync(20000);
    await expect(w.done).resolves.toBe("cancelled");
  });
  it("残りの秒は切り上げ、過ぎたら0", () => {
    expect(undoSecondsLeft(10_000, 4_100)).toBe(6);
    expect(undoSecondsLeft(10_000, 12_000)).toBe(0);
  });
});
