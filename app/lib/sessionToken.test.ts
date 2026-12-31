import { describe, it, expect } from "vitest";
import { encode } from "next-auth/jwt";
import { readSessionLogin } from "./sessionToken";

// テスト用の鍵（本物の鍵ではない）
const SECRET = "test-secret-for-session-token-0123456789";
const SECURE = "__Secure-authjs.session-token";
const PLAIN = "authjs.session-token";
const cookie = async (name: string, token: Record<string, unknown>, secret = SECRET) =>
  `${name}=${await encode({ token, secret, salt: name })}`;
const req = (url: string, c?: string) => new Request(url, { method: "POST", headers: c ? { cookie: c } : {} });

describe("セッションのクッキーからログインしている人を読む", () => {
  it("https は __Secure- のクッキーから読む", async () => {
    expect(await readSessionLogin(req("https://app.example.net/api/translate", await cookie(SECURE, { email: "user@example.com" })), SECRET)).toBe("user@example.com");
  });
  it("http は __Secure- の無いクッキーから読む。決め方がずれても読める", async () => {
    expect(await readSessionLogin(req("http://localhost/api/translate", await cookie(PLAIN, { email: "user@example.com" })), SECRET)).toBe("user@example.com");
    expect(await readSessionLogin(req("https://app.example.net/api/translate", await cookie(PLAIN, { email: "user@example.com" })), SECRET)).toBe("user@example.com");
  });
  it("期限の切れたアクセストークンでも、Google に取りに行かずに読める", async () => {
    expect(await readSessionLogin(req("https://app.example.net/api/translate", await cookie(SECURE, { email: "user@example.com", accessToken: "x", expiresAt: 0 })), SECRET)).toBe("user@example.com");
  });
  it("クッキーが無い・鍵が違う・壊れている・アドレスが無い・トークンを更新できないときは null", async () => {
    const url = "https://app.example.net/api/translate";
    expect(await readSessionLogin(req(url), SECRET)).toBeNull();
    expect(await readSessionLogin(req(url, await cookie(SECURE, { email: "user@example.com" }, "another-secret-0123456789abcdef")), SECRET)).toBeNull();
    expect(await readSessionLogin(req(url, `${SECURE}=broken`), SECRET)).toBeNull();
    expect(await readSessionLogin(req(url, await cookie(SECURE, { name: "x" })), SECRET)).toBeNull();
    expect(await readSessionLogin(req(url, await cookie(SECURE, { email: "user@example.com", error: "RefreshAccessTokenError" })), SECRET)).toBeNull();
    expect(await readSessionLogin(req(url, await cookie(SECURE, { email: "user@example.com" })), undefined)).toBeNull();
  });
});
