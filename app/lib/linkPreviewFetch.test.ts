import { describe, it, expect, vi } from "vitest";
import { fetchLinkPreview, MAX_HTML_BYTES, MAX_IMAGE_BYTES, MAX_REDIRECTS } from "./linkPreviewFetch";

const html = (body: string, type = "text/html; charset=utf-8") => new Response(body, { headers: { "content-type": type } });
const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
const image = (bytes: number, type = "image/png") => new Response(new Uint8Array(bytes), { headers: { "content-type": type } });
const fake = (routes: Record<string, () => Response>) => vi.fn(async (url: string | URL | Request) => (routes[String(url)] ?? (() => new Response("", { status: 404 })))());
const page = `<meta property="og:title" content="題"><meta property="og:image" content="/i.png">`;

describe("fetchLinkPreview", () => {
  it("タイトルと画像（data:）を返し、Cookie や Referer を送らない", async () => {
    const f = fake({ "https://example.com/a": () => html(page), "https://example.com/i.png": () => image(3) });
    const got = await fetchLinkPreview("https://example.com/a", { fetch: f });
    expect(got).toMatchObject({ host: "example.com", title: "題", image: "data:image/png;base64,AAAA" });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.redirect).toBe("manual");
    expect(Object.keys(init.headers as Record<string, string>)).toEqual(["Accept", "User-Agent"]);
  });
  it("内部アドレス・自分自身へは、直接でも転送でも取りに行かない", async () => {
    const f = fake({ "https://example.com/a": () => redirect("http://169.254.169.254/x"), "https://example.com/b": () => redirect("https://app.example.net/api/config") });
    expect(await fetchLinkPreview("http://127.0.0.1/", { fetch: f })).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(await fetchLinkPreview("https://example.com/a", { fetch: f })).toBeNull();
    expect(await fetchLinkPreview("https://example.com/b", { fetch: f, selfHost: "app.example.net" })).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("転送は上限まで", async () => {
    const chain = (n: number) => fake(Object.fromEntries([
      ...Array.from({ length: n }, (_, i) => [`https://example.com/${i}`, () => redirect(`/${i + 1}`)]),
      [`https://example.com/${n}`, () => html("<title>着いた</title>")],
    ]));
    expect((await fetchLinkPreview("https://example.com/0", { fetch: chain(MAX_REDIRECTS) }))?.title).toBe("着いた");
    expect(await fetchLinkPreview("https://example.com/0", { fetch: chain(MAX_REDIRECTS + 1) })).toBeNull();
  });
  it("HTML でないもの・失敗・例外は null", async () => {
    expect(await fetchLinkPreview("https://example.com/a", { fetch: fake({ "https://example.com/a": () => html("{}", "application/json") }) })).toBeNull();
    expect(await fetchLinkPreview("https://example.com/a", { fetch: fake({}) })).toBeNull();
    expect(await fetchLinkPreview("https://example.com/a", { fetch: vi.fn(async () => { throw new Error("x"); }) })).toBeNull();
  });
  it("時間切れは null", async () => {
    const f = vi.fn((_: string | URL | Request, init?: RequestInit) => new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("abort")))));
    expect(await fetchLinkPreview("https://example.com/a", { fetch: f, timeoutMs: 10 })).toBeNull();
  });
  it("HTML は先頭の上限までだけ読む", async () => {
    const at = async (pad: number) => (await fetchLinkPreview("https://example.com/a", { fetch: fake({ "https://example.com/a": () => html(" ".repeat(pad) + "<title>x</title>") }) }))?.title;
    expect(await at(MAX_HTML_BYTES - 16)).toBe("x");
    expect(await at(MAX_HTML_BYTES)).toBeUndefined();
  });
  it("画像は上限を超えたら・SVG なら付けない", async () => {
    const withImage = async (res: () => Response) => (await fetchLinkPreview("https://example.com/a", { fetch: fake({ "https://example.com/a": () => html(page), "https://example.com/i.png": res }) }))!;
    expect((await withImage(() => image(MAX_IMAGE_BYTES))).image).toBeDefined();
    expect((await withImage(() => image(MAX_IMAGE_BYTES + 1))).image).toBeUndefined();
    expect((await withImage(() => image(3, "image/svg+xml"))).image).toBeUndefined();
  });
  it("Shift_JIS のページを読む", async () => {
    const sjis = new Uint8Array([...new TextEncoder().encode("<title>"), 0x93, 0xfa, 0x96, 0x7b, ...new TextEncoder().encode("</title>")]);
    const f = fake({ "https://example.com/a": () => new Response(sjis, { headers: { "content-type": "text/html; charset=Shift_JIS" } }) });
    expect((await fetchLinkPreview("https://example.com/a", { fetch: f }))?.title).toBe("日本");
  });
});
