import { describe, it, expect } from "vitest";
import { checkSessionResponse, fetchSessionCheck, enqueueRelogin, reloginMessage, parseReloginFlag, isLoginErrorSearch, LOGIN_FAILED, MAX_RELOGIN_QUEUE, RELOGIN_EXPIRED, RELOGIN_SCOPE, type ReloginRequest } from "./relogin";

describe("再ログインの案内", () => {
  it("文言はログイン切れ・権限なし・ログインの失敗の3つだけ", () => {
    expect(reloginMessage("expired")).toBe("再ログインが必要です");
    expect(reloginMessage("scope")).toBe("再ログインと権限の同意が必要です");
    expect(RELOGIN_EXPIRED).toBe(reloginMessage("expired"));
    expect(RELOGIN_SCOPE).toBe(reloginMessage("scope"));
    expect(reloginMessage("failed")).toBe("ログインに失敗しました");
    expect(LOGIN_FAILED).toBe(reloginMessage("failed"));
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

describe("ログインの失敗の戻り（Auth.js の /?error=…）", () => {
  it("error が付いていれば失敗、無ければ失敗でない", () => {
    expect(isLoginErrorSearch("?error=AccessDenied")).toBe(true);
    expect(isLoginErrorSearch("?error=")).toBe(true);
    expect(isLoginErrorSearch("?a=1&error=Configuration")).toBe(true);
    expect(isLoginErrorSearch("")).toBe(false);
    expect(isLoginErrorSearch("?accountLinked=1")).toBe(false);
  });
});

describe("ログインが本当に切れたかの見分け", () => {
  it("200 でログインがあれば valid、無い・更新できないなら expired", () => {
    expect(checkSessionResponse(true, { user: { email: "user@example.com" } })).toBe("valid");
    expect(checkSessionResponse(true, null)).toBe("expired");
    expect(checkSessionResponse(true, {})).toBe("expired");
    expect(checkSessionResponse(true, { user: { email: "user@example.com" }, error: "RefreshAccessTokenError" })).toBe("expired");
  });
  it("断られた（5xx・429）ときはログインが切れたことにしない", () => {
    expect(checkSessionResponse(false, { message: "There was a problem with the server configuration." })).toBe("unknown");
    expect(checkSessionResponse(false, null)).toBe("unknown");
  });
  it("通信できない・中身が JSON でない（混んでいるときの HTML）ときは unknown", async () => {
    expect(await fetchSessionCheck(async () => { throw new TypeError("Failed to fetch"); })).toBe("unknown");
    expect(await fetchSessionCheck(async () => new Response("<html>503</html>", { status: 503 }))).toBe("unknown");
    expect(await fetchSessionCheck(async () => new Response("<html>ok</html>", { status: 200 }))).toBe("unknown");
    expect(await fetchSessionCheck(async () => new Response("{}", { status: 200 }))).toBe("expired");
    expect(await fetchSessionCheck(async () => new Response("null", { status: 200 }))).toBe("expired");
    expect(await fetchSessionCheck(async () => new Response(JSON.stringify({ user: { email: "user@example.com" } }), { status: 200 }))).toBe("valid");
  });
  it("返らないときは待ちを打ち切って unknown（「読み込み中」で止まらない）", async () => {
    const never = ((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    })) as unknown as typeof fetch;
    expect(await fetchSessionCheck(never, 10)).toBe("unknown");
  });
});
