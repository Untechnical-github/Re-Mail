import { describe, it, expect } from "vitest";
import { planLoadMore, recordFailure, failureCooldownMs, limitAutoAccounts, AUTO_PAGES_PER_ACCOUNT, MAX_LOAD_FAILURES, type LoadFailure } from "./loadMorePlan";

const A = "a@example.com", B = "b@example.com", C = "c@example.com";

describe("planLoadMore", () => {
  it("いま見ているタブのアカウントのうち、続きがあるものだけを読む（ほかのタブのアカウントは読まない）", () => {
    const plan = planLoadMore({ tokens: { [A]: "t1", [B]: "t2", [C]: null }, tabAccounts: [A, C], failures: {}, now: 0 });
    expect(plan).toEqual({ due: [A], waitMs: null, gaveUp: false });
  });
  it("続きの位置をまだ知らないアカウント・続きが無いアカウントは読まない", () => {
    expect(planLoadMore({ tokens: {}, tabAccounts: [A], failures: {}, now: 0 }).due).toEqual([]);
    expect(planLoadMore({ tokens: { [A]: null }, tabAccounts: [A], failures: {}, now: 0 }).due).toEqual([]);
  });
  it("失敗して待っているアカウントは待ち時間が過ぎるまで読まず、いちばん早い時刻を返す", () => {
    const failures: Record<string, LoadFailure> = { [A]: { count: 1, until: 5000 }, [B]: { count: 2, until: 3000 } };
    const plan = planLoadMore({ tokens: { [A]: "t", [B]: "t", [C]: "t" }, tabAccounts: [A, B, C], failures, now: 1000 });
    expect(plan).toEqual({ due: [C], waitMs: 2000, gaveUp: false });
    expect(planLoadMore({ tokens: { [A]: "t", [B]: "t" }, tabAccounts: [A, B], failures, now: 5000 }).due).toEqual([A, B]);
  });
  it("失敗の回数を使い切ったアカウントは読まず gaveUp にする。ほかのアカウントは読める", () => {
    const failures = { [A]: { count: MAX_LOAD_FAILURES, until: 0 } };
    expect(planLoadMore({ tokens: { [A]: "t", [B]: "t" }, tabAccounts: [A, B], failures, now: 99999 })).toEqual({ due: [B], waitMs: null, gaveUp: true });
  });
});

describe("recordFailure / failureCooldownMs", () => {
  it("待ちは 3・6・12・24 秒で、30秒を超えない", () => {
    expect([1, 2, 3, 4, 5, 9].map(failureCooldownMs)).toEqual([3000, 6000, 12000, 24000, 30000, 30000]);
  });
  it("失敗のたびに回数が増え、待ちの終わりの時刻が決まる", () => {
    const first = recordFailure(undefined, 1000);
    expect(first).toEqual({ count: 1, until: 4000 });
    expect(recordFailure(first, 4000)).toEqual({ count: 2, until: 10000 });
  });
});

describe("limitAutoAccounts", () => {
  it("自動で読むのは1アカウントあたり AUTO_PAGES_PER_ACCOUNT ページまで。使い切ったアカウントは自動では読まない", () => {
    const pages = { [A]: AUTO_PAGES_PER_ACCOUNT, [B]: AUTO_PAGES_PER_ACCOUNT - 1 };
    expect(limitAutoAccounts([A, B, C], pages, false)).toEqual([B, C]);
    expect(limitAutoAccounts([A], pages, false)).toEqual([]);
  });
  it("スクロール・ボタン（manual）では上限を数えず、どのアカウントも読む", () => {
    expect(limitAutoAccounts([A, B], { [A]: 99, [B]: 99 }, true)).toEqual([A, B]);
  });
});
