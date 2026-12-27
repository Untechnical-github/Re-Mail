import { describe, it, expect } from "vitest";
import { enqueueRelogin, reloginMessage, parseReloginFlag, MAX_RELOGIN_QUEUE, RELOGIN_EXPIRED, RELOGIN_SCOPE, type ReloginRequest } from "./relogin";

describe("再ログインの案内", () => {
  it("文言はログイン切れと権限なしの2つだけ", () => {
    expect(reloginMessage("expired")).toBe("再ログインが必要です");
    expect(reloginMessage("scope")).toBe("再ログインと権限の同意が必要です");
    expect(RELOGIN_EXPIRED).toBe(reloginMessage("expired"));
    expect(RELOGIN_SCOPE).toBe(reloginMessage("scope"));
  });
  it("同じアカウントは1つにまとめ、権限なしを優先する（大文字小文字は区別しない）", () => {
    let q: ReloginRequest[] = [];
    q = enqueueRelogin(q, { account: "a@example.com", reason: "expired" });
    q = enqueueRelogin(q, { account: "A@example.com", reason: "expired" });
    expect(q).toEqual([{ account: "a@example.com", reason: "expired" }]);
    q = enqueueRelogin(q, { account: "a@example.com", reason: "scope" });
    expect(q).toEqual([{ account: "a@example.com", reason: "scope" }]);
    q = enqueueRelogin(q, { account: "a@example.com", reason: "expired" });
    expect(q[0].reason).toBe("scope");
    q = enqueueRelogin(q, { account: "b@example.com", reason: "expired" });
    expect(q.map(r => r.account)).toEqual(["a@example.com", "b@example.com"]);
  });
  it("列は上限まで（上限ちょうどで止まる）", () => {
    let q: ReloginRequest[] = [];
    for (let i = 0; i < MAX_RELOGIN_QUEUE + 5; i++) q = enqueueRelogin(q, { account: `u${i}@example.com`, reason: "expired" });
    expect(q).toHaveLength(MAX_RELOGIN_QUEUE);
    expect(q[MAX_RELOGIN_QUEUE - 1].account).toBe(`u${MAX_RELOGIN_QUEUE - 1}@example.com`);
  });
  it("読み込み直す前の印は理由だけ読む", () => {
    expect(parseReloginFlag("expired")).toBe("expired");
    expect(parseReloginFlag("scope")).toBe("scope");
    expect(parseReloginFlag(null)).toBeNull();
    expect(parseReloginFlag("user@example.com")).toBeNull();
  });
});
