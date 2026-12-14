import { describe, it, expect } from "vitest";
import { parsePublicUrl, previewableUrl, previewCandidates, parsePreviewMeta, MAX_PREVIEWS_PER_MAIL, MAX_PREVIEW_URL_LENGTH } from "./linkPreview";

describe("parsePublicUrl（SSRF 対策）", () => {
  it("公開のドメインの http / https だけを通す", () => {
    expect(parsePublicUrl("https://example.com/a?b=1")?.hostname).toBe("example.com");
    expect(parsePublicUrl("http://sub.example.co.jp/")).not.toBeNull();
    expect(parsePublicUrl("https://example.com:443/")).not.toBeNull();
  });
  it.each([
    "ftp://example.com/", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x",
    "http://localhost/", "http://localhost./", "http://foo.localhost/", "http://intranet/", "http://db.internal/", "http://printer.local/",
    "http://127.0.0.1/", "http://2130706433/", "http://0x7f.0.0.1/", "http://10.0.0.1/", "http://169.254.169.254/latest", "http://8.8.8.8/",
    "http://[::1]/", "http://[fd00::1]/", "https://user:pass@example.com/", "https://example.com:8080/", "not a url", "",
  ])("%s は断る", url => expect(parsePublicUrl(url)).toBeNull());
  it("長さの上限の境界", () => {
    const base = "https://example.com/";
    expect(parsePublicUrl(base + "a".repeat(MAX_PREVIEW_URL_LENGTH - base.length))).not.toBeNull();
    expect(parsePublicUrl(base + "a".repeat(MAX_PREVIEW_URL_LENGTH - base.length + 1))).toBeNull();
  });
});

describe("previewableUrl（開くと何かが起きる URL は取らない）", () => {
  it.each([
    "https://example.com/unsubscribe?u=1", "https://example.com/email/verify", "https://example.com/reset-password",
    "https://example.com/a?token=abc", "https://example.com/opt-out", "https://example.com/accept", "https://example.com/?code=123",
    "https://example.com/c/aB3dE5gH7jK9mN1pQ3sT5vX7", "https://example.com/m/123e4567-e89b-12d3-a456-426614174000",
  ])("%s は取らない", url => expect(previewableUrl(url)).toBeNull());
  it("普通の記事・動画は取る（# は落とす）", () => {
    expect(previewableUrl("https://example.com/blog/2026-12-14-new-product-launch-announcement#top")).toBe("https://example.com/blog/2026-12-14-new-product-launch-announcement");
    expect(previewableUrl("https://example.com/watch?v=dQw4w9WgXcQ")).not.toBeNull();
    expect(previewableUrl("https://example.com/authors/news")).not.toBeNull();
  });
});

describe("previewCandidates", () => {
  it("本文の URL → 本文に文字があるリンクの順。重なりを除き上限まで", () => {
    const body = "見て https://a.example.com/x。 https://a.example.com/x と 詳しくはこちら https://b.example.com/ https://c.example.com/ https://d.example.com/";
    expect(previewCandidates(body)).toEqual(["https://a.example.com/x", "https://b.example.com/", "https://c.example.com/"]);
    expect(previewCandidates(body).length).toBe(MAX_PREVIEWS_PER_MAIL);
    expect(previewCandidates("詳しくはこちら", [{ text: "詳しくはこちら", href: "https://example.com/p" }, { text: "画面に無い", href: "https://example.com/q" }]))
      .toEqual(["https://example.com/p"]);
    expect(previewCandidates("http://localhost/ http://127.0.0.1/")).toEqual([]);
  });
});

describe("parsePreviewMeta", () => {
  it("og を優先し、無ければ title と description。文字参照は戻す", () => {
    expect(parsePreviewMeta(`<head><title>T</title><meta property="og:title" content="A &amp; B > C"><meta name="description" content='説明'><meta property=og:image content=/i.png></head>`))
      .toEqual({ title: "A & B > C", description: "説明", image: "/i.png" });
    expect(parsePreviewMeta("<title lang=ja>\n  題 名 </title>").title).toBe("題 名");
    expect(parsePreviewMeta("<p>なし</p>").title).toBeUndefined();
    expect(parsePreviewMeta("<title>壊れ�た</title>").title).toBeUndefined();
  });
  it("長いタイトルは切り、壊れた大量のタグでも固まらない", () => {
    expect(parsePreviewMeta(`<title>${"あ".repeat(500)}</title>`).title).toHaveLength(201);
    const started = Date.now();
    parsePreviewMeta("<meta ".repeat(80_000) + "<title".repeat(1000));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
