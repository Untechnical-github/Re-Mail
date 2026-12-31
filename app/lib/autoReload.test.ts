import { describe, it, expect, vi } from "vitest";
import { planAutoReload, tryAutoReload, AUTO_RELOAD_KEY, AUTO_RELOAD_MAX, AUTO_RELOAD_WINDOW_MS } from "./autoReload";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

describe("画面を読み込めなかったときの自動の読み込み直し", () => {
  it("記録が無ければ読み込み直し、時刻を残す", () => {
    expect(planAutoReload(null, 1000)).toEqual({ reload: true, next: "[1000]" });
  });
  it("直近の間に上限の回数まで。上限に達したら読み込み直さない", () => {
    let stored: string | null = null;
    for (let i = 0; i < AUTO_RELOAD_MAX; i++) {
      const p = planAutoReload(stored, 1000 + i);
      expect(p.reload).toBe(true);
      stored = p.next;
    }
    expect(planAutoReload(stored, 2000).reload).toBe(false);
  });
  it("間があけば（境目ちょうどから）また読み込み直す", () => {
    const stored = JSON.stringify(Array.from({ length: AUTO_RELOAD_MAX }, () => 0));
    expect(planAutoReload(stored, AUTO_RELOAD_WINDOW_MS - 1).reload).toBe(false);
    expect(planAutoReload(stored, AUTO_RELOAD_WINDOW_MS).reload).toBe(true);
  });
  it("壊れた記録・未来の時刻・長すぎる記録でも止まらず、記録は上限の数までに切る", () => {
    expect(planAutoReload("{", 1000).reload).toBe(true);
    expect(planAutoReload('"x"', 1000).reload).toBe(true);
    expect(planAutoReload(JSON.stringify([5000, 6000, "a", null]), 1000).reload).toBe(true);
    const long = JSON.stringify(Array.from({ length: 10_000 }, (_, i) => i));
    const p = planAutoReload(long, 10_000);
    expect(p.reload).toBe(false);
    expect((JSON.parse(p.next) as number[]).length).toBe(AUTO_RELOAD_MAX);
  });
  it("tryAutoReload は記録を残してから読み込み直し、上限に達したら読み込み直さない", () => {
    const s = memory();
    const reload = vi.fn();
    for (let i = 0; i < AUTO_RELOAD_MAX; i++) expect(tryAutoReload(s, 1000 + i, reload)).toBe(true);
    expect(tryAutoReload(s, 2000, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(AUTO_RELOAD_MAX);
    expect(s.getItem(AUTO_RELOAD_KEY)).not.toBeNull();
  });
  it("記録を残せないときは読み込み直さない（繰り返しを止められないため）", () => {
    const reload = vi.fn();
    expect(tryAutoReload(null, 1000, reload)).toBe(false);
    expect(tryAutoReload({ getItem: () => null, setItem: () => { throw new Error("quota"); } }, 1000, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
