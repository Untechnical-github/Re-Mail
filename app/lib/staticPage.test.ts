import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { extractInlineScripts, buildHeadersFile, assertStaticPageHtml, HEADERS_LINE_MAX } from "./staticPage";
import { buildContentSecurityPolicy, SECURITY_HEADERS, STATIC_PAGE_CACHE_CONTROL } from "./securityHeaders";

const page = (scripts: string) => `<!DOCTYPE html><html lang="ja"><head><script src="/_next/static/chunks/a.js" async=""></script></head><body>${scripts}</body></html>`;

describe("extractInlineScripts", () => {
  it("src の無い <script> の中身だけを、そのまま（空白も含めて）取り出す", () => {
    const html = page(`<script>self.__next_f=self.__next_f||[]</script><script id="x">self.__next_f.push([1,"a\\u003c/script\\u003e"])\n</script><SCRIPT type="module" SRC="/b.js"></SCRIPT>`);
    expect(extractInlineScripts(html)).toEqual([
      { attrs: "", content: "self.__next_f=self.__next_f||[]" },
      { attrs: ' id="x"', content: 'self.__next_f.push([1,"a\\u003c/script\\u003e"])\n' },
    ]);
  });
  it("<scripts> のような別のタグは数えない。data-src は src ではない", () => {
    expect(extractInlineScripts(`<scripts>x</scripts><script data-src="a">y</script>`)).toEqual([{ attrs: ' data-src="a"', content: "y" }]);
  });
  it("閉じていない <script> は失敗にする（壊れた HTML を配らない）", () => {
    expect(() => extractInlineScripts("<script>x")).toThrow();
  });
});

describe("assertStaticPageHtml", () => {
  it("インラインスクリプトがあり nonce の無い HTML を受け付ける", () => {
    expect(assertStaticPageHtml(page("<script>a()</script>"))).toHaveLength(1);
  });
  it("nonce 付き（開くたびに描いた HTML）・インラインスクリプトが無い・HTML でないものは失敗", () => {
    expect(() => assertStaticPageHtml(page('<script nonce="abc">a()</script>'))).toThrow(/nonce/);
    expect(() => assertStaticPageHtml(page(""))).toThrow(/インラインスクリプト/);
    expect(() => assertStaticPageHtml("not html")).toThrow();
  });
});

describe("ハッシュの CSP", () => {
  const hashOf = (s: string) => `sha256-${createHash("sha256").update(s, "utf8").digest("base64")}`;
  it("script-src に 'self' とハッシュと Picker（ドライブから添付）だけを入れ、'unsafe-inline' と nonce は入れない。ほかの項目は nonce の版と同じ", () => {
    const h = [hashOf("a()"), hashOf("日本語()")];
    const csp = buildContentSecurityPolicy(undefined, h);
    const scriptSrc = csp.split("; ").find(s => s.startsWith("script-src"))!;
    expect(scriptSrc).toBe(`script-src 'self' '${h[0]}' '${h[1]}' https://apis.google.com`);
    expect(scriptSrc).not.toContain("unsafe-inline");
    expect(scriptSrc).not.toContain("nonce");
    const rest = (c: string) => c.split("; ").filter(s => !s.startsWith("script-src"));
    expect(rest(csp)).toEqual(rest(buildContentSecurityPolicy("n0nce")));
  });
  it("ハッシュの形が違えば失敗（CSP に別の値を入れさせない）", () => {
    expect(() => buildContentSecurityPolicy(undefined, ["sha256-x' 'unsafe-inline"])).toThrow();
    expect(() => buildContentSecurityPolicy(undefined, ["sha384-" + "A".repeat(64)])).toThrow();
  });
  it("ハッシュも nonce も無ければ 'self' と Picker だけ（HTML 以外の応答）", () => {
    expect(buildContentSecurityPolicy()).toContain("script-src 'self' https://apis.google.com;");
  });
});

describe("buildHeadersFile", () => {
  it("パスとヘッダーを Cloudflare の _headers の形で書く", () => {
    const text = buildHeadersFile([{ path: "/", headers: [{ key: "Cache-Control", value: STATIC_PAGE_CACHE_CONTROL }, ...SECURITY_HEADERS.slice(0, 1)] }]);
    expect(text).toBe("/\n  Cache-Control: no-cache\n  X-Frame-Options: DENY\n");
  });
  it("改行の入った値・長すぎる行・正しくないパスは失敗にする", () => {
    expect(() => buildHeadersFile([{ path: "/", headers: [{ key: "X", value: "a\nb" }] }])).toThrow();
    expect(() => buildHeadersFile([{ path: "/", headers: [{ key: "X", value: "a".repeat(HEADERS_LINE_MAX) }] }])).toThrow(/長すぎ/);
    expect(() => buildHeadersFile([{ path: "no-slash", headers: [] }])).toThrow();
    expect(() => buildHeadersFile([{ path: "/", headers: [{ key: "A:B", value: "x" }] }])).toThrow();
  });
});
