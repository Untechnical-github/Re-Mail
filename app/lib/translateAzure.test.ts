import { describe, it, expect } from "vitest";
import { translateWithAzure } from "./translateAzure";
import { AZURE_MAX_ELEMENTS } from "./translate";

type Call = { url: string; init: RequestInit };
function fakeFetch(respond: (body: { Text: string }[]) => Response) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(JSON.parse(String(init.body)) as { Text: string }[]);
  }) as unknown as typeof fetch;
  return { f, calls };
}
const echo = (body: { Text: string }[]) => new Response(JSON.stringify(body.map(b => ({ detectedLanguage: { language: "en" }, translations: [{ text: `訳:${b.Text}` }] }))), { status: 200 });

describe("translateWithAzure", () => {
  it("鍵と言語を付けて送り、訳を順に返す（地域は指定したときだけ）", async () => {
    const { f, calls } = fakeFetch(echo);
    const r = await translateWithAzure(["a", "b"], "ja", { key: "test-key", fetch: f });
    expect(r).toEqual({ ok: true, texts: ["訳:a", "訳:b"], from: ["en", "en"] });
    expect(calls[0].url).toBe("https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=ja");
    const h = calls[0].init.headers as Record<string, string>;
    expect(h["Ocp-Apim-Subscription-Key"]).toBe("test-key");
    expect(h["Ocp-Apim-Subscription-Region"]).toBeUndefined();
    await translateWithAzure(["a"], "ja", { key: "k", region: "japaneast", fetch: f });
    expect((calls[1].init.headers as Record<string, string>)["Ocp-Apim-Subscription-Region"]).toBe("japaneast");
  });
  it("Azure の上限の件数を超えるものは分けて送る", async () => {
    const { f, calls } = fakeFetch(echo);
    const texts = Array.from({ length: AZURE_MAX_ELEMENTS + 5 }, (_, i) => String(i));
    const r = await translateWithAzure(texts, "ja", { key: "k", fetch: f });
    expect(calls.length).toBe(2);
    expect(r.ok && r.texts.length).toBe(texts.length);
  });
  it("失敗・形の違う応答は ok: false（送り直さない）", async () => {
    const bad = fakeFetch(() => new Response("{}", { status: 403 }));
    expect(await translateWithAzure(["a"], "ja", { key: "k", fetch: bad.f })).toEqual({ ok: false, status: 403 });
    expect(bad.calls.length).toBe(1);
    const odd = fakeFetch(() => new Response("[]", { status: 200 }));
    expect(await translateWithAzure(["a"], "ja", { key: "k", fetch: odd.f })).toEqual({ ok: false, status: 502 });
  });
});
