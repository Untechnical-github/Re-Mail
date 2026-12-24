import { describe, it, expect } from "vitest";
import { loadSendAsUntilReady, sendAsRetryDelay } from "./sendAsRetry";

describe("sendAsRetryDelay", () => {
  it("間隔は伸びて最後の値で頭打ち", () => {
    expect([0, 1, 2, 3, 4, 100].map(sendAsRetryDelay)).toEqual([5000, 10000, 20000, 30000, 30000, 30000]);
    expect(sendAsRetryDelay(-1)).toBe(5000);
  });
});

describe("loadSendAsUntilReady", () => {
  it("読めるまで読み直し、読めたら一覧を返す", async () => {
    const results: (string[] | null)[] = [null, null, ["a"]];
    const waits: number[] = [];
    const out = await loadSendAsUntilReady(async () => results.shift() ?? null, () => true, { sleep: async ms => { waits.push(ms); } });
    expect(out).toEqual(["a"]);
    expect(waits).toEqual([5000, 10000]);
  });
  it("対象が変わったら読み直しをやめる", async () => {
    let calls = 0;
    let alive = true;
    const out = await loadSendAsUntilReady(async () => { calls++; return null; }, () => alive, { sleep: async () => { alive = false; } });
    expect(out).toBeNull();
    expect(calls).toBe(1);
  });
  it("読み込み中に対象が変わったら、読めた結果でも使わない", async () => {
    let alive = true;
    const out = await loadSendAsUntilReady(async () => { alive = false; return ["a"]; }, () => alive);
    expect(out).toBeNull();
  });
  it("空の一覧も読めた扱い", async () => {
    expect(await loadSendAsUntilReady(async () => [], () => true)).toEqual([]);
  });
});
