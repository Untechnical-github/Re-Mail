import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { createFakeD1, type FakeD1 } from "../../lib/fakeD1.testutil";
import { MONTHLY_TRANSLATE_CHARS } from "../../lib/translate";

const ctx = vi.hoisted(() => ({ session: null as unknown, env: {} as Record<string, unknown> }));
vi.mock("../../../auth", () => ({ auth: async () => ctx.session }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: ctx.env }) }));

let POST: typeof import("./route").POST;
beforeAll(async () => {
  // テスト用の鍵（本物の鍵ではない）
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  POST = (await import("./route")).POST;
});
const post = (body: unknown) => POST(new Request("https://app.example.net/api/translate", { method: "POST", body: JSON.stringify(body) }));

let db: FakeD1;
const azure = vi.fn();
beforeEach(() => {
  db = createFakeD1();
  ctx.session = { user: { email: "owner@example.com" } };
  ctx.env = { DB: db, AZURE_TRANSLATOR_KEY: "test-key" };
  azure.mockReset();
  vi.stubGlobal("fetch", azure);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("/api/translate", () => {
  it("未ログインは 401、形が違えば 400、鍵が無ければ 503（Azure につながない）", async () => {
    ctx.session = null;
    expect((await post({ texts: ["Hi"], to: "ja" })).status).toBe(401);
    ctx.session = { user: { email: "owner@example.com" } };
    expect((await post({ texts: ["Hi"], to: "xx" })).status).toBe(400);
    ctx.env = { DB: db };
    expect((await post({ texts: ["Hi"], to: "ja" })).status).toBe(503);
    expect(azure).not.toHaveBeenCalled();
  });
  it("訳を返し、文字数を数える", async () => {
    azure.mockResolvedValue(new Response(JSON.stringify([{ detectedLanguage: { language: "en" }, translations: [{ text: "やあ" }] }])));
    const res = await post({ texts: ["Hi"], to: "ja" });
    expect(await res.json()).toEqual({ texts: ["やあ"], from: ["en"] });
    expect(db.dump("translate_usage").map(r => r.chars)).toEqual([2]);
  });
  it("メールがもともと翻訳先の言語で送らなかった短いまとまりは数えない", async () => {
    const long = "あ".repeat(30);
    azure.mockResolvedValue(new Response(JSON.stringify([{ detectedLanguage: { language: "ja" }, translations: [{ text: long }] }])));
    const res = await post({ texts: ["OK", long], to: "ja" });
    expect(await res.json()).toEqual({ texts: ["OK", long], from: ["ja", "ja"] });
    expect(azure).toHaveBeenCalledTimes(1);
    expect(db.dump("translate_usage").map(r => r.chars)).toEqual([30]);
  });
  it("月の上限を超えれば 429（Azure につながない）", async () => {
    const big = "a".repeat(50_000);
    azure.mockImplementation(async (_u: string, init: RequestInit) => new Response(JSON.stringify((JSON.parse(String(init.body)) as unknown[]).map(() => ({ translations: [{ text: "x" }] })))));
    for (let i = 0; i < MONTHLY_TRANSLATE_CHARS / big.length; i++) expect((await post({ texts: [big], to: "ja" })).status).toBe(200);
    const calls = azure.mock.calls.length;
    expect((await post({ texts: ["a"], to: "ja" })).status).toBe(429);
    expect(azure.mock.calls.length).toBe(calls);
  });
  it("Azure が失敗すれば 502 で、数えた分は戻す", async () => {
    azure.mockResolvedValue(new Response("{}", { status: 500 }));
    expect((await post({ texts: ["Hi"], to: "ja" })).status).toBe(502);
    expect(azure).toHaveBeenCalledTimes(1);
    expect(db.dump("translate_usage").map(r => r.chars)).toEqual([0]);
  });
});
