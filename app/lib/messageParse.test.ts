import { describe, it, expect } from "vitest";
import {
  LIMITS, stripTags, getTextBody, getHtmlBody, extractAttachments, extractHtmlLinks, stripHtmlQuote,
  looksLikeForward, stripLooseCssRules, removeTagBlocks, cleanseBody, parseMessageDetail, parseMessageLite, LITE_MESSAGE_FIELDS, LITE_METADATA_HEADERS, liteMessageQuery, parseInternalDate, parseReceivedTime, RECEIVED_HEADER_MAX, type GmailMessagePart,
  extractContentIdParts, referencesContentId, hasCalendarPart, inviteOf, invitePartsOf,
} from "./messageParse";

const b64url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_");

// 壊れた・悪意のある入力でも、この時間内に終わること（後戻りが爆発する正規表現を使っていないこと）を確かめる
const FAST_MS = 1500;
const timed = <T,>(fn: () => T): { value: T; ms: number } => {
  const start = performance.now();
  const value = fn();
  return { value, ms: performance.now() - start };
};

describe("MIME の木をたどる処理", () => {
  it("text/plain を優先し、無ければ text/html", () => {
    const payload: GmailMessagePart = { mimeType: "multipart/alternative", parts: [
      { mimeType: "text/html", body: { data: b64url("<p>html</p>") } },
      { mimeType: "text/plain", body: { data: b64url("plain") } },
    ] };
    expect(getTextBody(payload)).toBe("plain");
    expect(getTextBody({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64url("<p>h</p>") } }] })).toBe("<p>h</p>");
  });

  it("入れ子が深すぎるメールでも落ちず、上限より深いパートは見ない", () => {
    let deep: GmailMessagePart = { mimeType: "text/plain", body: { data: b64url("奥の本文") } };
    for (let i = 0; i < 5000; i++) deep = { mimeType: "multipart/mixed", parts: [deep] };
    const { value, ms } = timed(() => getTextBody(deep));
    expect(value).toBe("");
    expect(ms).toBeLessThan(FAST_MS);
    expect(getHtmlBody(deep)).toBe("");
    expect(extractAttachments(deep)).toEqual([]);
  });

  it("パートが大量でも上限までしか見ない", () => {
    const parts = Array.from({ length: 10_000 }, (_, i) => ({ mimeType: "application/pdf", filename: `a${i}.pdf`, body: { attachmentId: `id${i}`, size: 1 } }));
    const atts = extractAttachments({ mimeType: "multipart/mixed", parts });
    expect(atts.length).toBeLessThan(LIMITS.mimeParts);
  });

  it("壊れた base64 でも例外にしない", () => {
    expect(getTextBody({ mimeType: "text/plain", body: { data: "***" } })).toBe("");
  });
});

describe("extractHtmlLinks", () => {
  it("リンクの文字と URL を取り出す（URL そのままの文字や重複は除く）", () => {
    const html = '<a href="https://example.com/a">詳細はこちら</a> <A HREF=https://example.com/b><b>申し込む</b></A> <a href="https://example.com/c">https://example.com/c</a> <a href="https://example.com/d">詳細はこちら</a> <abbr>x</abbr>';
    expect(extractHtmlLinks(html)).toEqual([
      { text: "詳細はこちら", href: "https://example.com/a" },
      { text: "申し込む", href: "https://example.com/b" },
    ]);
  });

  it("閉じタグの無い <a> が大量にあっても固まらない", () => {
    const html = '<a href="https://example.com/x">'.repeat(100_000);
    const { value, ms } = timed(() => extractHtmlLinks(html));
    expect(value).toEqual([]);
    expect(ms).toBeLessThan(FAST_MS);
  });

  it("取り出すリンクは上限まで", () => {
    const html = Array.from({ length: 1000 }, (_, i) => `<a href="https://example.com/${i}">リンク${i}</a>`).join("");
    expect(extractHtmlLinks(html)).toHaveLength(LIMITS.links);
  });
});

describe("stripHtmlQuote", () => {
  it("gmail_quote・gmail_attr・blockquote から後ろを切る", () => {
    expect(stripHtmlQuote('<div>本文</div><div class="gmail_quote"><div>引用</div></div>')).toBe("<div>本文</div>");
    expect(stripHtmlQuote('<p>本文</p><div dir="ltr" class="gmail_attr">日時</div>')).toBe("<p>本文</p>");
    expect(stripHtmlQuote("<p>本文</p><blockquote>引用</blockquote>")).toBe("<p>本文</p>");
  });

  it("本文の中に gmail_quote という語があるだけなら切らない", () => {
    expect(stripHtmlQuote("<p>gmail_quote の話</p>")).toBe("<p>gmail_quote の話</p>");
  });

  it("巨大なタグでも固まらない", () => {
    const html = "<div " + "a".repeat(1_000_000) + " gmail_quote>";
    const { ms } = timed(() => stripHtmlQuote(html));
    expect(ms).toBeLessThan(FAST_MS);
  });
});

describe("looksLikeForward", () => {
  it("件名の Fwd: か、引用でない転送の見出しで判定する", () => {
    expect(looksLikeForward("Fwd: x", "")).toBe(true);
    expect(looksLikeForward("x", "メモ\n---------- Forwarded message ---------\nFrom: a")).toBe(true);
    expect(looksLikeForward("x", "> ---------- Forwarded message ---------")).toBe(false);
    expect(looksLikeForward("x", "普通の本文")).toBe(false);
  });
});

describe("stripLooseCssRules", () => {
  it("紛れ込んだ CSS の宣言だけを消す", () => {
    expect(stripLooseCssRules("本文\n.cls { color: red; font-size: 12px; }\n続き")).toBe("本文\n\n続き");
    expect(stripLooseCssRules("数式 {a, b} はそのまま")).toBe("数式 {a, b} はそのまま");
  });

  it("閉じていない { が大量にあっても固まらない", () => {
    const text = "x { a: b; ".repeat(9_000);
    const { ms } = timed(() => stripLooseCssRules(text));
    expect(ms).toBeLessThan(FAST_MS);
  });

  it("長すぎる本文では何もしない", () => {
    const text = ".c { color: red; }" + "あ".repeat(LIMITS.cssRuleChars);
    expect(stripLooseCssRules(text)).toBe(text);
  });
});

describe("removeTagBlocks", () => {
  it("閉じたブロックだけを消し、閉じていなければ残す", () => {
    expect(removeTagBlocks("a<style>x</style>b<STYLE type=x>y</STYLE>c", "style")).toBe("abc");
    expect(removeTagBlocks("a<style>x", "style")).toBe("a<style>x");
  });

  it("閉じていない <style が大量にあっても固まらない", () => {
    const { ms } = timed(() => removeTagBlocks("<style>".repeat(200_000), "style"));
    expect(ms).toBeLessThan(FAST_MS);
  });
});

describe("cleanseBody", () => {
  it("タグ・文字参照・引用を取り除く", () => {
    expect(cleanseBody("<p>こんにちは&nbsp;&#x1F600;</p><style>.a{}</style>\n\n2026年1月1日(木) 9:00 相手 <a@example.com>:\n> 前のメール")).toBe("こんにちは 😀");
  });

  it("長い本文も切らずに全文を整形する", () => {
    const out = cleanseBody("<b>x</b>".repeat(400_000) + "<p>末尾</p>");
    expect(out.length).toBe(400_000 + 2);
    expect(out.endsWith("x末尾")).toBe(true);
  });

  it("閉じない < が大量にある長い本文でも固まらず、文字はそのまま残す", () => {
    const { ms, value } = timed(() => cleanseBody("<".repeat(1_000_000) + "end"));
    expect(ms).toBeLessThan(FAST_MS);
    expect(value).toBe("<".repeat(1_000_000) + "end");
  });
});

describe("stripTags", () => {
  it("<…> を取り除き、> の無い < と <> は残す", () => {
    expect(stripTags("a<b>c</b>d")).toBe("acd");
    expect(stripTags("1 < 2")).toBe("1 < 2");
    expect(stripTags("<>x<b>y")).toBe("<>xy");
    expect(stripTags("<<a>z")).toBe("z");
    expect(stripTags("x<a")).toBe("x<a");
  });
});

describe("parseMessageDetail", () => {
  it("ヘッダーと本文・Cc・Reply-To・References を取り出す", () => {
    const m = parseMessageDetail({
      id: "abc123", threadId: "t1", snippet: "s", labelIds: ["INBOX"],
      payload: { mimeType: "text/plain", headers: [
        { name: "Subject", value: "=?UTF-8?B?" + btoa(String.fromCharCode(...new TextEncoder().encode("件名"))) + "?=" },
        { name: "From", value: "相手 <a@example.com>" }, { name: "To", value: "me@example.com" },
        { name: "Cc", value: "c@example.com" }, { name: "Reply-To", value: "r@example.com" },
        { name: "Message-ID", value: "<m@example.com>" }, { name: "References", value: "<r1@example.com>" },
      ], body: { data: b64url("本文") } },
    });
    expect(m).toMatchObject({ subject: "件名", cc: "c@example.com", replyTo: "r@example.com", references: "<r1@example.com>", body: "本文", messageIdHeader: "<m@example.com>" });
  });

  it("送信済みのメールの Bcc を取り出す（無ければ undefined）", () => {
    const sent = parseMessageDetail({
      id: "abc124", threadId: "t1", snippet: "s", labelIds: ["SENT"],
      payload: { mimeType: "text/plain", headers: [
        { name: "From", value: "me@example.com" }, { name: "To", value: "a@example.com" },
        { name: "Bcc", value: "=?UTF-8?B?" + btoa(String.fromCharCode(...new TextEncoder().encode("鈴木"))) + "?= <b@example.com>" },
      ], body: { data: b64url("本文") } },
    });
    expect(sent.bcc).toBe("鈴木 <b@example.com>");
    expect(parseMessageDetail({ id: "abc125", threadId: "t1", payload: { headers: [{ name: "To", value: "a@example.com" }] } }).bcc).toBeUndefined();
  });

  it("internalDate（Gmail が受け取った時刻）を数で持つ。無い・数字でない・0・負なら付けない", () => {
    const base = { id: "abc126", threadId: "t1", payload: { headers: [{ name: "Date", value: "Sun, 25 Oct 2026 00:51:58 +0900" }] } };
    expect(parseMessageDetail({ ...base, internalDate: "1792857131999" }).internalDate).toBe(1792857131999);
    expect(parseMessageDetail(base).internalDate).toBeUndefined();
    expect(parseMessageDetail({ ...base, internalDate: "abc" }).internalDate).toBeUndefined();
    expect(parseMessageDetail({ ...base, internalDate: "0" }).internalDate).toBeUndefined();
    expect(parseMessageDetail({ ...base, internalDate: "-1000" }).internalDate).toBeUndefined();
    expect(parseMessageDetail({ ...base, internalDate: "" }).internalDate).toBeUndefined();
  });
  it("一番上の Received の日付を receivedAt に持つ", () => {
    const m = parseMessageDetail({ id: "abc127", threadId: "t1", payload: { headers: [
      { name: "Received", value: "by 2002:a05:6000:1:b0:1 with SMTP id x;\r\n        Sat, 24 Oct 2026 08:52:11 -0700 (PDT)" },
      { name: "Received", value: "from mail.example.com by mx.example.com; Sat, 24 Oct 2026 08:40:00 -0700" },
      { name: "Date", value: "Sun, 25 Oct 2026 00:51:58 +0900" },
    ] } });
    expect(m.receivedAt).toBe(Date.UTC(2026, 9, 24, 15, 52, 11));
    expect(parseMessageDetail({ id: "abc128", threadId: "t1", payload: { headers: [{ name: "Date", value: "Sun, 25 Oct 2026 00:51:58 +0900" }] } }).receivedAt).toBeUndefined();
  });

  it("parseReceivedTime：「;」が無い・日付が壊れている・空・極端に長いものは読まない", () => {
    expect(parseReceivedTime("by x; Sat, 24 Oct 2026 08:52:11 -0700 (PDT)")).toBe(Date.UTC(2026, 9, 24, 15, 52, 11));
    expect(parseReceivedTime("by x;Sat, 24 Oct 2026 23:59:59 +0000")).toBe(Date.UTC(2026, 9, 24, 23, 59, 59));
    // 最後の「;」より後ろを使う
    expect(parseReceivedTime("from a (b; c) by x; Sat, 24 Oct 2026 08:52:11 +0000")).toBe(Date.UTC(2026, 9, 24, 8, 52, 11));
    for (const v of [undefined, "", "by x with SMTP id y", "by x; 壊れた日付", "by x;", "by x; (PDT)", "by x; Thu, 01 Jan 1970 00:00:00 +0000"]) expect(parseReceivedTime(v)).toBeUndefined();
    const long = "by " + "x".repeat(RECEIVED_HEADER_MAX) + "; Sat, 24 Oct 2026 08:52:11 +0000";
    expect(parseReceivedTime(long)).toBeUndefined();
    const justFits = "by x; Sat, 24 Oct 2026 08:52:11 +0000".padStart(RECEIVED_HEADER_MAX, " ");
    expect(parseReceivedTime(justFits)).toBe(Date.UTC(2026, 9, 24, 8, 52, 11));
    // 「(」や「;」だらけでも線形で終わる
    expect(parseReceivedTime(";(".repeat(400))).toBeUndefined();
  });

  it("parseInternalDate は文字列・数のどちらも受け、壊れた値は undefined", () => {
    expect(parseInternalDate("1")).toBe(1);
    expect(parseInternalDate(1792857131999)).toBe(1792857131999);
    for (const v of [undefined, null, "", " ", "abc", "1e400", 0, -1, NaN, Infinity, {}, []]) expect(parseInternalDate(v)).toBeUndefined();
  });

  it("payload が無い・壊れていても例外にしない", () => {
    expect(parseMessageDetail({ id: "abc123", threadId: "t1" })).toMatchObject({ subject: "(件名なし)", body: "", attachments: [] });
  });
});

describe("本文の charset（UTF-8 として正しくないときだけ、書かれた charset で読む）", () => {
  const b64url = (bytes: number[]) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
  const jis = [0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x38, 0x6c, 0x1b, 0x28, 0x42];
  const sjis = [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea];
  const part = (mimeType: string, charset: string, bytes: number[]) => ({ mimeType, headers: [{ name: "Content-Type", value: `${mimeType}; charset="${charset}"` }], body: { data: b64url(bytes) } });

  it("ISO-2022-JP の text/plain を文字化けさせずに読む", () => {
    expect(getTextBody(part("text/plain", "ISO-2022-JP", jis))).toBe("日本語");
  });

  it("multipart の中の Shift_JIS のテキストと HTML も、それぞれの charset で読む", () => {
    const payload = { mimeType: "multipart/alternative", parts: [part("text/plain", "Shift_JIS", sjis), part("text/html", "Shift_JIS", [0x3c, 0x70, 0x3e, ...sjis, 0x3c, 0x2f, 0x70, 0x3e])] };
    expect(getTextBody(payload)).toBe("日本語");
    expect(getHtmlBody(payload)).toBe("<p>日本語</p>");
  });

  it("Gmail が UTF-8 に直した本文は、Content-Type が Shift_JIS のままでも UTF-8 として読む（実機の挙動）", () => {
    expect(getTextBody(part("text/plain", "Shift_JIS", Array.from(new TextEncoder().encode("これは Shift_JIS の本文"))))).toBe("これは Shift_JIS の本文");
  });

  it("charset が無ければ UTF-8 として読む", () => {
    expect(getTextBody({ mimeType: "text/plain", body: { data: b64url(Array.from(new TextEncoder().encode("あい"))) } })).toBe("あい");
  });
});

describe("extractContentIdParts / referencesContentId", () => {
  const payload = {
    mimeType: "multipart/related",
    parts: [
      { mimeType: "text/html", body: { data: "" } },
      { mimeType: "image/png", filename: "blue.png", headers: [{ name: "Content-ID", value: "<blue_square@example>" }, { name: "Content-Disposition", value: "inline" }], body: { attachmentId: "att1", size: 10 } },
      { mimeType: "application/pdf", filename: "a.pdf", headers: [], body: { attachmentId: "att2", size: 20 } },
    ],
  };

  it("Content-ID を持つパートだけを、<> を外した ID つきで返す", () => {
    expect(extractContentIdParts(payload)).toEqual([{ filename: "blue.png", mimeType: "image/png", size: 10, attachmentId: "att1", contentId: "blue_square@example" }]);
  });

  it("HTML が cid: で参照しているかを見る", () => {
    expect(referencesContentId('<img src="cid:Blue_Square@example">', "blue_square@example")).toBe(true);
    expect(referencesContentId('<img src="cid:other">', "blue_square@example")).toBe(false);
  });
});

describe("extractAttachments（本文の HTML を渡したとき）", () => {
  const part = (over: Partial<GmailMessagePart> & { cid?: string; disp?: string }): GmailMessagePart => ({
    mimeType: over.mimeType || "image/png",
    filename: over.filename ?? "",
    headers: [
      ...(over.cid ? [{ name: "Content-ID", value: `<${over.cid}>` }] : []),
      ...(over.disp ? [{ name: "Content-Disposition", value: over.disp }] : []),
    ],
    body: { attachmentId: over.body?.attachmentId || "x", size: 5 },
  });

  it("本文から cid: で参照される画像は並べず、参照されていないインラインの画像は添付として並べる（純正 Gmail と同じ）", () => {
    const payload: GmailMessagePart = { mimeType: "multipart/mixed", parts: [
      part({ filename: "shown.png", cid: "a@example.com", disp: "inline", body: { attachmentId: "A" } }),
      part({ filename: "photo.jpg", mimeType: "image/jpeg", disp: "inline", body: { attachmentId: "B" } }),
      part({ filename: "doc.pdf", mimeType: "application/pdf", disp: "attachment", body: { attachmentId: "C" } }),
    ] };
    const html = '<p>本文</p><img src="cid:a@example.com">';
    expect(extractAttachments(payload, html).map(a => a.attachmentId)).toEqual(["B", "C"]);
    // HTML を渡さないときはこれまでどおり（インラインは並べない）
    expect(extractAttachments(payload).map(a => a.attachmentId)).toEqual(["C"]);
  });

  it("名前のない本文中の写真も、参照されていなければ消さずに並べる。画像でない名前なしのパートは並べない", () => {
    const payload: GmailMessagePart = { mimeType: "multipart/mixed", parts: [
      part({ mimeType: "image/jpeg", disp: "inline", body: { attachmentId: "P" } }),
      part({ mimeType: "text/calendar", body: { attachmentId: "Q" } }),
      part({ mimeType: "application/pkcs7-signature", filename: "smime.p7s", body: { attachmentId: "S" } }),
    ] };
    expect(extractAttachments(payload, "")).toEqual([{ filename: "image.jpeg", mimeType: "image/jpeg", size: 5, attachmentId: "P" }]);
  });

  it("本文の HTML・テキストのパートはファイル名があっても並べず、Content-Disposition: attachment の HTML は並べる", () => {
    const payload: GmailMessagePart = { mimeType: "multipart/mixed", parts: [
      { mimeType: "multipart/alternative", parts: [
        part({ mimeType: "text/plain", filename: "body.txt", body: { attachmentId: "T" } }),
        part({ mimeType: "text/html", filename: "body.html", body: { attachmentId: "H" } }),
        part({ mimeType: "text/html", filename: "inline.html", disp: "inline", body: { attachmentId: "I" } }),
      ] },
      part({ mimeType: "text/html", filename: "report.html", disp: 'attachment; filename="report.html"', body: { attachmentId: "R" } }),
    ] };
    expect(extractAttachments(payload, "").map(a => a.attachmentId)).toEqual(["R"]);
    expect(extractAttachments(payload).map(a => a.attachmentId)).toEqual(["R"]);
  });

  it("Content-Disposition: attachment でファイル名が無いパートは「noname」で並べる（text/plain・text/html も。attachment でないものは並べない）", () => {
    const payload: GmailMessagePart = { mimeType: "multipart/mixed", parts: [
      part({ mimeType: "application/octet-stream", disp: "attachment", body: { attachmentId: "A" } }),
      part({ mimeType: "text/plain", disp: "attachment", body: { attachmentId: "T" } }),
      part({ mimeType: "text/html", disp: "attachment", body: { attachmentId: "H" } }),
      part({ mimeType: "message/delivery-status", body: { attachmentId: "D" } }),
      part({ mimeType: "application/pdf", disp: "attachment", filename: "  ", body: { attachmentId: "B" } }),
    ] };
    const expected = ["A", "T", "H", "B"];
    expect(extractAttachments(payload, "")).toHaveLength(4);
    expect(extractAttachments(payload, "").map(a => a.attachmentId)).toEqual(expected);
    expect(extractAttachments(payload).map(a => a.attachmentId)).toEqual(expected);
    expect(extractAttachments(payload).every(a => a.filename === "noname")).toBe(true);
  });

  it("招待の ics（text/calendar・application/ics）は並べず、attachment 指定の ics は並べる。hasCalendar は変わらない", () => {
    const payload: GmailMessagePart = { mimeType: "multipart/mixed", parts: [
      part({ mimeType: "text/calendar", filename: "invite.ics", body: { attachmentId: "C" } }),
      part({ mimeType: "application/ics", filename: "invite.ics", disp: "inline", body: { attachmentId: "A" } }),
      part({ mimeType: "text/calendar", filename: "event.ics", disp: 'attachment; filename="event.ics"', body: { attachmentId: "E" } }),
      part({ mimeType: "text/x-amp-html", filename: "amp.html", body: { attachmentId: "X" } }),
    ] };
    expect(extractAttachments(payload, "").map(a => a.attachmentId)).toEqual(["E"]);
    expect(extractAttachments(payload).map(a => a.attachmentId)).toEqual(["E"]);
    expect(hasCalendarPart(payload)).toBe(true);
  });

  it("parseMessageDetail でも、参照されていないインラインの画像が添付に出る", () => {
    const parsed = parseMessageDetail({ id: "m1", threadId: "t1", payload: { mimeType: "multipart/mixed", headers: [{ name: "From", value: "user@example.com" }], parts: [
      { mimeType: "text/html", body: { data: b64url("<p>写真です</p>") } },
      part({ filename: "IMG_0001.HEIC", mimeType: "image/heic", disp: "inline", body: { attachmentId: "H" } }),
    ] } });
    expect(parsed.attachments.map(a => a.filename)).toEqual(["IMG_0001.HEIC"]);
  });
});

describe("parseMessageDetail の Delivered-To", () => {
  it("複数の Delivered-To をつなぎ、5つまでにする（無ければ undefined）", () => {
    const headers = [{ name: "From", value: "a@example.net" }, { name: "To", value: "list@example.net" }];
    const many = Array.from({ length: 7 }, (_, i) => ({ name: "Delivered-To", value: `d${i}@example.com` }));
    const m = parseMessageDetail({ id: "x1", threadId: "t", snippet: "s", labelIds: ["INBOX"], payload: { mimeType: "text/plain", headers: [...headers, ...many], body: { data: b64url("b") } } });
    expect(m.deliveredTo).toBe("d0@example.com, d1@example.com, d2@example.com, d3@example.com, d4@example.com");
    const none = parseMessageDetail({ id: "x2", threadId: "t", snippet: "s", labelIds: ["INBOX"], payload: { mimeType: "text/plain", headers, body: { data: b64url("b") } } });
    expect(none.deliveredTo).toBeUndefined();
  });
});

describe("parseMessageLite（本文を取らない軽い取得）", () => {
  const headers = [
    { name: "Subject", value: "見積もり" }, { name: "From", value: "相手 <a@example.com>" }, { name: "To", value: "me@example.com" },
    { name: "Cc", value: "c@example.com" }, { name: "Message-ID", value: "<m@example.com>" }, { name: "In-Reply-To", value: "<p@example.com>" },
    { name: "References", value: "<p@example.com>" }, { name: "Date", value: "Mon, 1 Dec 2026 10:00:00 +0900" },
  ];
  const lite = {
    id: "abc200", threadId: "t1", snippet: "こんにちは &amp; よろしく", labelIds: ["INBOX", "UNREAD"], internalDate: "1795000000000",
    payload: { mimeType: "multipart/mixed", headers, parts: [
      { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { size: 10 } }, { mimeType: "text/html", body: { size: 20 } }] },
      { mimeType: "image/png", filename: "", headers: [{ name: "Content-ID", value: "<img1>" }, { name: "Content-Disposition", value: "inline" }], body: { attachmentId: "att1", size: 5 } },
      { mimeType: "application/pdf", filename: "見積書.pdf", headers: [{ name: "Content-Disposition", value: "attachment" }], body: { attachmentId: "att2", size: 100 } },
    ] },
  };

  it("ヘッダーの項目は本文ありの取得と同じにし、partial を付け、本文の欄は冒頭（snippet）を整えたもの", () => {
    const m = parseMessageLite(lite);
    const full = parseMessageDetail(lite);
    for (const k of ["id", "threadId", "subject", "from", "to", "cc", "bcc", "replyTo", "deliveredTo", "date", "internalDate", "receivedAt", "labelIds", "messageIdHeader", "references"] as const) {
      expect(m[k]).toEqual(full[k]);
    }
    expect(m.partial).toBe(true);
    expect(m.body).toBe("こんにちは & よろしく");
    expect(m.inReplyTo).toBe("<p@example.com>");
    // metadata ではパートの組み立てが返らないので、添付の一覧・HTML かどうか・リンクは「まだ分からない」（undefined。「添付なし」の [] とは別）
    expect(m.attachments).toBeUndefined();
    expect(m.hasHtml).toBeUndefined();
    expect(m.htmlLinks).toBeUndefined();
  });

  it("parseMessageDetail の ヘッダー由来の項目を使っている日時・Received も同じ（metadataHeaders に Received を含める）", () => {
    const withReceived = { ...lite, payload: { ...lite.payload, headers: [...headers, { name: "Received", value: "from x by y; Mon, 1 Dec 2026 10:00:05 +0900" }] } };
    expect(parseMessageLite(withReceived).receivedAt).toBe(parseMessageDetail(withReceived).receivedAt);
    expect(parseMessageLite(withReceived).receivedAt).toBeDefined();
  });

  it("本文が無くても空にしない（冒頭も無ければ空）。転送は件名と冒頭で仮に判定する", () => {
    expect(parseMessageLite({ id: "abc201", threadId: "t", payload: { headers: [] } }).body).toBe("");
    const fwd = parseMessageLite({ id: "abc202", threadId: "t", snippet: "---------- Forwarded message ---------", payload: { headers: [{ name: "Subject", value: "Fwd: 資料" }, { name: "In-Reply-To", value: "<x@example.com>" }] } });
    expect(fwd.isForward).toBe(true);
    expect(fwd.inReplyTo).toBeUndefined();
  });

  it("一覧の取得は format=metadata で、必要なヘッダーだけを metadataHeaders に並べ、fields は項目とヘッダーだけ（パート・本文を取らない）", () => {
    const q = liteMessageQuery();
    const params = new URLSearchParams(q);
    expect(params.get("format")).toBe("metadata");
    expect(params.getAll("metadataHeaders")).toEqual([...LITE_METADATA_HEADERS]);
    // parseHeaderFields が読むヘッダーをすべて含む（足りないと、宛先・件名・返信の紐づけが欠ける）
    for (const h of ["From", "To", "Cc", "Bcc", "Subject", "Date", "Message-ID", "In-Reply-To", "References", "Reply-To", "Delivered-To", "Received"]) {
      expect(params.getAll("metadataHeaders")).toContain(h);
    }
    expect(params.get("fields")).toBe(LITE_MESSAGE_FIELDS);
    expect(LITE_MESSAGE_FIELDS).toBe("id,threadId,snippet,labelIds,internalDate,payload/headers");
    expect(LITE_MESSAGE_FIELDS).not.toMatch(/parts|body/);
  });
});

describe("予定のカード（inviteOf）", () => {
  const cal = (method: string) => ["BEGIN:VCALENDAR", `METHOD:${method}`, "BEGIN:VEVENT", "UID:u1", "DTSTART:20270105T010000Z", "ORGANIZER:mailto:o@example.com", "SUMMARY:定例", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const ct = (v: string) => [{ name: "Content-Type", value: v }];
  it("本文の text/calendar を読み、添付の invite.ics より先に使う", () => {
    const payload: GmailMessagePart = { mimeType: "multipart/mixed", parts: [
      { mimeType: "application/ics", filename: "invite.ics", headers: ct('application/ics; name="invite.ics"'), body: { attachmentId: "A", size: 300 } },
      { mimeType: "multipart/alternative", parts: [
        { mimeType: "text/plain", body: { data: b64url("本文") } },
        { mimeType: "text/calendar", headers: ct('text/calendar; charset="UTF-8"; method=REQUEST'), body: { data: b64url(cal("REQUEST")) } },
      ] },
    ] };
    expect(invitePartsOf(payload).map(p => p.attachmentId || "data")).toEqual(["data", "A"]);
    const inv = inviteOf(payload);
    expect(inv && typeof inv === "object" && inv.summary).toBe("定例");
    expect(parseMessageDetail({ id: "m1", threadId: "t1", payload: { ...payload, headers: [] } }).invite).toEqual(inv);
  });
  it("PUBLISH はただの予定のカード、読めなければ null、添付にしか無ければ \"file\"、招待が無ければ undefined", () => {
    const pub = inviteOf({ mimeType: "text/calendar", body: { data: b64url(cal("PUBLISH")) } });
    expect(pub && typeof pub === "object" && pub.method).toBe("PUBLISH");
    expect(inviteOf({ mimeType: "text/calendar", body: { data: b64url("BEGIN:VCALENDAR\r\nEND:VCALENDAR") } })).toBeNull();
    expect(inviteOf({ mimeType: "multipart/mixed", parts: [{ mimeType: "application/ics", filename: "invite.ics", body: { attachmentId: "A", size: 10 } }] })).toBe("file");
    expect(inviteOf({ mimeType: "text/plain", body: { data: b64url("x") } })).toBeUndefined();
    expect(parseMessageDetail({ id: "m2", threadId: "t2", payload: { mimeType: "text/plain", headers: [], body: { data: b64url("x") } } })).not.toHaveProperty("invite");
  });
  it("Content-Type の method= を使う。大きすぎるパートは見ない", () => {
    const noMethod = cal("REQUEST").replace("METHOD:REQUEST\r\n", "");
    const inv = inviteOf({ mimeType: "text/calendar", headers: ct("text/calendar; method=REQUEST"), body: { data: b64url(noMethod) } });
    expect(inv && typeof inv === "object" && inv.method).toBe("REQUEST");
    expect(inviteOf({ mimeType: "text/calendar", body: { attachmentId: "B", size: 10_000_000 } })).toBeUndefined();
  });
});
