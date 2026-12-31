import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { toCachedEmail, selectEmailsToCache, readCacheEntry, MAIL_LIST_CACHE_MAX, MAIL_LIST_CACHE_MAX_AGE_MS, MAIL_LIST_CACHE_VERSION } from "./mailListCache";

const A = "me@example.com", B = "work@example.com";
const mail = (id: string, extra: Partial<Email> = {}): Email => ({
  id, threadId: `t${id}`, subject: "件名", from: "相手 <a@example.com>", to: A, date: "Mon, 1 Dec 2026 10:00:00 +0900",
  body: "本文の全部。秘密の内容", snippet: "本文の全部。秘密", labelIds: ["INBOX"], accountId: A, ...extra,
});
const NOW = 1_800_000_000_000;

describe("toCachedEmail", () => {
  it("本文・HTML のリンクを置かず、本文の欄は冒頭（snippet）にして partial を付ける", () => {
    const c = toCachedEmail(mail("a1", { htmlLinks: [{ text: "x", href: "https://example.com" }], hasHtml: true, cc: "c@example.com", messageIdHeader: "<m@example.com>", attachments: [{ filename: "a.pdf", mimeType: "application/pdf", size: 3, attachmentId: "x" }] }));
    expect(c.body).toBe("本文の全部。秘密");
    expect(c.body).not.toContain("秘密の内容");
    expect(c.htmlLinks).toBeUndefined();
    expect(c.partial).toBe(true);
    expect(c).toMatchObject({ cc: "c@example.com", messageIdHeader: "<m@example.com>", hasHtml: true, accountId: A, attachments: [{ filename: "a.pdf", mimeType: "application/pdf", size: 3, attachmentId: "x" }] });
  });
  it("冒頭の文字参照を戻す", () => {
    expect(toCachedEmail(mail("a2", { snippet: "A &amp; B &#39;x&#39;" })).body).toBe("A & B 'x'");
  });
});

describe("selectEmailsToCache", () => {
  it("そのアカウントのメールを場所・印の枠で新しい順（同じ時刻は ID の大きい順）に。仮のメール・下書きは置かず、アーカイブ・ゴミ箱も残す", () => {
    const list = [
      mail("a1", { date: "Mon, 1 Dec 2026 10:00:00 +0900" }),
      mail("a2", { date: "Tue, 2 Dec 2026 10:00:00 +0900", labelIds: ["SENT"] }),
      mail("fake-1"),
      mail("a3", { labelIds: ["DRAFT"] }),
      mail("a4", { labelIds: [] }),
      mail("a5", { labelIds: ["TRASH", "INBOX"] }),
      mail("b1", { accountId: B }),
      mail("a6", { accountId: undefined }),
    ];
    expect(selectEmailsToCache(list, A, A).map(e => e.id)).toEqual(["a2", "a6", "a5", "a4", "a1"]);
    expect(selectEmailsToCache(list, "ME@example.com", A).map(e => e.id)).toEqual(["a2", "a6", "a5", "a4", "a1"]);
    expect(selectEmailsToCache(list, B, A).map(e => e.id)).toEqual(["b1"]);
    expect(selectEmailsToCache(list, A, A).find(e => e.id === "a6")!.accountId).toBe(A);
  });
  it("受信箱が多くてもアーカイブ・ゴミ箱・スター付きの枠は残る", () => {
    const inbox = Array.from({ length: MAIL_LIST_CACHE_MAX }, (_, i) => mail(`i${i}`, { date: new Date(NOW + i * 1000).toUTCString() }));
    const old = new Date(NOW - 1000).toUTCString();
    const list = [...inbox, mail("arch", { date: old, labelIds: [] }), mail("trash", { date: old, labelIds: ["TRASH"] }), mail("star", { date: old, labelIds: ["INBOX", "STARRED"] })];
    const ids = selectEmailsToCache(list, A, A).map(e => e.id);
    expect(ids).toHaveLength(MAIL_LIST_CACHE_MAX);
    expect(ids).toEqual(expect.arrayContaining(["arch", "trash", "star"]));
  });
  it("上限を超えた分は古いほうから置かない", () => {
    const list = Array.from({ length: MAIL_LIST_CACHE_MAX + 5 }, (_, i) => mail(`a${i}`, { date: new Date(NOW + i * 1000).toUTCString() }));
    const out = selectEmailsToCache(list, A, A);
    expect(out).toHaveLength(MAIL_LIST_CACHE_MAX);
    expect(out[0].id).toBe(`a${MAIL_LIST_CACHE_MAX + 4}`);
  });
});

describe("readCacheEntry", () => {
  const entry = (extra: Record<string, unknown> = {}) => ({ v: MAIL_LIST_CACHE_VERSION, owner: A, account: A, savedAt: NOW - 1000, historyId: "12345", emails: [toCachedEmail(mail("a1"))], ...extra });
  it("正しいものは読み戻す（partial とアカウントを付ける）", () => {
    const r = readCacheEntry(entry(), A, A, NOW);
    expect(r?.historyId).toBe("12345");
    expect(r?.emails[0]).toMatchObject({ id: "a1", partial: true, accountId: A, body: "本文の全部。秘密" });
  });
  it("版・持ち主・アカウントが違う、古すぎる・未来、historyId が数字でない、メールが無いものは使わない", () => {
    expect(readCacheEntry(entry({ v: 0 }), A, A, NOW)).toBeNull();
    expect(readCacheEntry(entry({ owner: B }), A, A, NOW)).toBeNull();
    expect(readCacheEntry(entry(), A, B, NOW)).toBeNull();
    expect(readCacheEntry(entry({ savedAt: NOW - MAIL_LIST_CACHE_MAX_AGE_MS - 1 }), A, A, NOW)).toBeNull();
    expect(readCacheEntry(entry({ savedAt: NOW + 10 * 60_000 }), A, A, NOW)).toBeNull();
    expect(readCacheEntry(entry({ historyId: "abc" }), A, A, NOW)).toBeNull();
    expect(readCacheEntry(entry({ emails: [] }), A, A, NOW)).toBeNull();
    expect(readCacheEntry(null, A, A, NOW)).toBeNull();
    expect(readCacheEntry("x", A, A, NOW)).toBeNull();
  });
  it("壊れたメール（ID・ラベルが無い・ID に記号）と重なりは捨て、ほかは読む。長すぎる文字は切る", () => {
    const r = readCacheEntry(entry({ emails: [null, { id: "a/b", labelIds: [] }, { id: "a2" }, toCachedEmail(mail("a1")), toCachedEmail(mail("a1")), { ...toCachedEmail(mail("a3")), subject: "x".repeat(10_000), attachments: [{ filename: "f" }, 3] }] }), A, A, NOW);
    expect(r?.emails.map(e => e.id)).toEqual(["a1", "a3"]);
    expect(r?.emails[1].subject.length).toBe(4000);
    expect(r?.emails[1].attachments).toEqual([{ filename: "f", mimeType: "application/octet-stream", size: 0, attachmentId: undefined }]);
  });
  it("大文字小文字の違うアカウント・持ち主は同じとみなす", () => {
    expect(readCacheEntry(entry({ owner: "Me@Example.com", account: "ME@example.com" }), A, A, NOW)).not.toBeNull();
  });
});

describe("未読・添付タブのキャッシュ", () => {
  it("hasAttachment の印を置いて読み戻せる", () => {
    const c = toCachedEmail(mail("att", { hasAttachment: true }));
    expect(c.hasAttachment).toBe(true);
    const entry = readCacheEntry({ v: MAIL_LIST_CACHE_VERSION, owner: A, account: A, savedAt: NOW - 1000, historyId: "12345", emails: [c] }, A, A, NOW);
    expect(entry?.emails[0].hasAttachment).toBe(true);
  });
  it("受信箱が多くても未読・添付の枠は残る", () => {
    const inbox = Array.from({ length: MAIL_LIST_CACHE_MAX }, (_, i) => mail(`i${i}`, { date: new Date(NOW + i * 1000).toUTCString() }));
    const old = new Date(NOW - 1000).toUTCString();
    const list = [...inbox, mail("unread", { date: old, labelIds: ["INBOX", "UNREAD"] }), mail("att", { date: old, hasAttachment: true })];
    const ids = selectEmailsToCache(list, A, A).map(e => e.id);
    expect(ids).toEqual(expect.arrayContaining(["unread", "att"]));
  });
});
