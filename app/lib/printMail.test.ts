import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { buildPrintHtml, printDate, printHeaderHtml } from "./printMail";
import { preparePrintHtml } from "./emailHtml";

const mail = (o: Partial<Email> = {}): Email => ({
  id: "m1", threadId: "t1", subject: "件名", from: "A <a@example.com>", to: "b@example.com", date: "Thu, 31 Dec 2026 01:02:03 +0900",
  body: "本文", snippet: "", labelIds: [], ...o,
});

describe("printHeaderHtml", () => {
  it("件名・差出人・日時・宛先の順に並べ、Cc・Bcc・添付は入っているときだけ出す", () => {
    const h = printHeaderHtml(mail());
    const order = ["件名", "差出人", "日時", "宛先"].map((k) => h.indexOf(k));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(h).not.toContain("Cc");
    expect(h).not.toContain("Bcc");
    const h2 = printHeaderHtml(mail({ cc: "c@example.com", bcc: "d@example.com", attachments: [{ filename: "a.pdf", mimeType: "application/pdf", size: 1 }] }));
    expect(h2).toContain("c@example.com");
    expect(h2).toContain("d@example.com");
    expect(h2).toContain("a.pdf");
  });
  it("値は escape し、件名が空なら（件名なし）", () => {
    const h = printHeaderHtml(mail({ subject: "", from: '<img src=x onerror="1">' }));
    expect(h).toContain("(件名なし)");
    expect(h).not.toContain("<img");
    expect(h).toContain("&lt;img");
  });
});

describe("printDate", () => {
  it("読めない日付は届いた文字のまま、空は空", () => {
    expect(printDate("not a date")).toBe("not a date");
    expect(printDate("")).toBe("");
    expect(printDate("Thu, 31 Dec 2026 01:02:03 +0900")).toContain("2026");
  });
});

describe("buildPrintHtml", () => {
  it("テキストのメールは本文を escape して見出しの後ろに出し、スクリプトを許さない CSP を持つ", () => {
    const h = buildPrintHtml(mail({ body: "<script>x</script>\n2行目" }), null, true);
    expect(h).toContain("&lt;script&gt;");
    expect(h.indexOf("宛先")).toBeLessThan(h.indexOf("2行目"));
    expect(h).toContain("default-src 'none'");
    expect(h).not.toContain("img-src *");
  });
  it("HTML のメールは本文の HTML のまま使い、外部の画像は allowRemote に従う", () => {
    const html = '<html><head><title>t</title></head><body><p class="x">本文</p><img src="https://example.com/a.png"></body></html>';
    const off = buildPrintHtml(mail(), html, false);
    const on = buildPrintHtml(mail(), html, true);
    expect(off).toContain('<p class="x">本文</p>');
    expect(off).not.toContain("img-src *");
    expect(on).toContain("img-src *");
    expect(off.indexOf("宛先")).toBeLessThan(off.indexOf("本文</p>"));
  });
});

describe("preparePrintHtml", () => {
  const hd = "<H>";
  it("CSP は head の先頭、見出しは body の先頭に入り、refresh の meta は取り除く", () => {
    const out = preparePrintHtml('<html><head><meta http-equiv="refresh" content="0;url=https://example.com"></head><body class="b">x</body></html>', false, hd);
    expect(out).not.toContain("refresh");
    expect(out.indexOf("<head>") + 6).toBe(out.indexOf("<meta http-equiv=\"Content-Security-Policy\""));
    expect(out).toContain('<body class="b"><H>x');
  });
  it("head が無い・body が無い・どちらも無い形でも CSP と見出しを入れる", () => {
    for (const raw of ["<body>x</body>", "<head><title>t</title></head><p>x</p>", "<p>x</p>"]) {
      const out = preparePrintHtml(raw, false, hd);
      expect(out).toContain("Content-Security-Policy");
      expect(out).toContain(hd);
      expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf(hd));
    }
  });
  it("見出しの $ は置き換えの記号として働かない", () => {
    expect(preparePrintHtml("<body>x</body>", false, "$&$1")).toContain("<body>$&$1x");
  });
  it("巨大な入力でも固まらない", () => {
    const t = Date.now();
    preparePrintHtml("<meta ".repeat(100_000) + "<body>", false, hd);
    expect(Date.now() - t).toBeLessThan(2000);
  });
});
