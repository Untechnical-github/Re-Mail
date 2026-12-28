import { describe, it, expect } from "vitest";
import { loadWithRetry, LOAD_RETRY_DELAYS_MS, LOADING, loadFailed, RETRY } from "./loadRetry";

const noSleep = async () => {};

describe("読み込めるまで取り直す", () => {
  it("文言は「読み込み中」「〇〇の読み込みに失敗しました」「再試行」", () => {
    expect([LOADING, RETRY]).toEqual(["読み込み中", "再試行"]);
    expect(loadFailed("署名・差出人")).toBe("署名・差出人の読み込みに失敗しました");
    expect(loadFailed("下書き")).toBe("下書きの読み込みに失敗しました");
  });
  it("読めたらそこで止める", async () => {
    let n = 0;
    const r = await loadWithRetry(async () => ++n, v => v >= 2, { sleep: noSleep });
    expect(r).toBe(2);
    expect(n).toBe(2);
  });
  it("回数の上限まで取り直し、読めなければ最後の結果を返す（最初の1回＋待ちの数）", async () => {
    let n = 0;
    const waits: number[] = [];
    const r = await loadWithRetry(async () => { n++; return false; }, v => v, { sleep: async ms => { waits.push(ms); } });
    expect(r).toBe(false);
    expect(n).toBe(LOAD_RETRY_DELAYS_MS.length + 1);
    expect(waits).toEqual([...LOAD_RETRY_DELAYS_MS]);
  });
  it("最後の1回で読めれば読めた結果を返す", async () => {
    let n = 0;
    const r = await loadWithRetry(async () => ++n, v => v > LOAD_RETRY_DELAYS_MS.length, { sleep: noSleep });
    expect(r).toBe(LOAD_RETRY_DELAYS_MS.length + 1);
  });
  it("取り直しても変わらない失敗（done）は取り直さない", async () => {
    let n = 0;
    await loadWithRetry(async () => { n++; return "reauth"; }, v => v === "reauth", { sleep: noSleep });
    expect(n).toBe(1);
  });
  it("止める合図があれば待ちのあとも取り直さない", async () => {
    let n = 0, stop = false;
    await loadWithRetry(async () => { n++; return false; }, v => v, { sleep: async () => { stop = true; }, stop: () => stop });
    expect(n).toBe(1);
  });
});

describe("取り直す失敗", () => {
  it("通信できない・時間切れ・利用上限・5xx だけ取り直す", async () => {
    const { isRetryableStatus } = await import("./loadRetry");
    for (const s of [0, 408, 429, 500, 502, 503]) expect(isRetryableStatus(s)).toBe(true);
    for (const s of [200, 400, 401, 403, 404, 409, 499]) expect(isRetryableStatus(s)).toBe(false);
  });
  it("通信できないあと読めれば読めた応答、ログイン切れは1回で返す", async () => {
    const { fetchUntilLoaded } = await import("./loadRetry");
    let n = 0;
    const ok = await fetchUntilLoaded(async () => { n++; if (n < 3) throw new Error("offline"); return new Response("{}", { status: 200 }); }, { sleep: noSleep });
    expect(ok?.status).toBe(200);
    expect(n).toBe(3);
    n = 0;
    const r401 = await fetchUntilLoaded(async () => { n++; return new Response("{}", { status: 401 }); }, { sleep: noSleep });
    expect(r401?.status).toBe(401);
    expect(n).toBe(1);
    n = 0;
    const gone = await fetchUntilLoaded(async () => { n++; throw new Error("offline"); }, { sleep: noSleep });
    expect(gone).toBeNull();
    expect(n).toBe(LOAD_RETRY_DELAYS_MS.length + 1);
  });
});
