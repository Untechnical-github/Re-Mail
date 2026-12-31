import { INVITE_PARSE_VERSION } from "./calendarInvite";
import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import {
  toBodyEntry, readBodyEntry, applyCachedBody, planBodyPrune, saveBodies, readBodies, removeBodies, pruneBodyCaches, removeAccountBodyCache, clearBodyCaches,
  BODY_CACHE_MAX_AGE_MS, BODY_CACHE_MAX_ENTRY_BYTES, BODY_CACHE_VERSION, type BodyStore,
} from "./mailBodyCache";

const ME = "me@example.com", B = "work@example.com";
const NOW = 1_800_000_000_000;
const full = (id: string, extra: Partial<Email> = {}): Email => ({
  id, threadId: "t" + id, subject: "件名", from: "相手 <a@example.com>", to: ME, date: "Mon, 1 Dec 2026 10:00:00 +0900", body: `本文 ${id}`, snippet: "冒頭",
  labelIds: ["INBOX"], accountId: ME, htmlLinks: [{ text: "リンク", href: "https://example.com/x" }], hasHtml: true,
  attachments: [{ filename: "見積書.pdf", mimeType: "application/pdf", size: 100, attachmentId: "att" }], ...extra,
});
const memStore = (): BodyStore & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return {
    data,
    getItem: async <T,>(k: string) => (data.has(k) ? (JSON.parse(JSON.stringify(data.get(k))) as T) : null),
    setItem: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); },
    removeItem: async (k) => { data.delete(k); },
    keys: async () => [...data.keys()],
    clear: async () => { data.clear(); },
  };
};

describe("toBodyEntry / readBodyEntry", () => {
  it("予定のカード（invite）を置いて戻す。招待があるのに invite の無い古いものは使わない", () => {
    const invite = { method: "REQUEST" as const, uid: "u1", sequence: 0, summary: "定例", location: "", organizer: { name: "", email: "o@example.com" },
      start: { kind: "date" as const, date: "2027-01-05" }, end: { kind: "date" as const, date: "2027-01-06" }, cancelled: false, answerable: true, importable: true };
    const back = (e: Email) => readBodyEntry(JSON.parse(JSON.stringify(toBodyEntry(e, ME, ME, NOW))), ME, ME, e.id, NOW);
    expect(back(full("c1", { hasCalendar: true, invite }))?.email.invite).toEqual(invite);
    expect(back(full("c2", { hasCalendar: true, invite: "file" }))?.email.invite).toBe("file");
    expect(back(full("c3", { hasCalendar: true, invite: null }))?.email.invite).toBeNull();
    expect(back(full("c4", { hasCalendar: true }))).toBeNull();
    expect(back(full("c5", { hasCalendar: true, invite: { ...invite, method: "X" } as unknown as typeof invite }))).toBeNull();
    expect(back(full("c6", { hasCalendar: false }))?.email.invite).toBeUndefined();
  });
  it("招待の読み方の版（iv）が今と違う招待のメールは使わない（ゲスト・PUBLISH を足す前に置いたもの）", () => {
    const entry = JSON.parse(JSON.stringify(toBodyEntry(full("d1", { hasCalendar: true, invite: null }), ME, ME, NOW)));
    expect(entry.iv).toBe(INVITE_PARSE_VERSION);
    expect(readBodyEntry({ ...entry, iv: undefined }, ME, ME, "d1", NOW)).toBeNull();
    expect(readBodyEntry({ ...entry, iv: INVITE_PARSE_VERSION - 1 }, ME, ME, "d1", NOW)).toBeNull();
    const plain = JSON.parse(JSON.stringify(toBodyEntry(full("d2", { hasCalendar: false }), ME, ME, NOW)));
    expect(plain.iv).toBeUndefined();
    expect(readBodyEntry(plain, ME, ME, "d2", NOW)).not.toBeNull();
  });
  it("本文・リンク・添付の一覧を置き、partial・仮のメール・下書きは置かない", () => {
    const e = toBodyEntry(full("a1"), ME, ME, NOW)!;
    expect(e.email).toMatchObject({ body: "本文 a1", hasHtml: true, htmlLinks: [{ text: "リンク", href: "https://example.com/x" }], attachments: [{ filename: "見積書.pdf", size: 100, attachmentId: "att" }] });
    expect(toBodyEntry(full("a2", { partial: true }), ME, ME, NOW)).toBeNull();
    expect(toBodyEntry(full("fake-1"), ME, ME, NOW)).toBeNull();
    expect(toBodyEntry(full("a3", { labelIds: ["DRAFT"] }), ME, ME, NOW)).toBeNull();
  });
  it("1通が大きすぎるものは置かない", () => {
    expect(toBodyEntry(full("a4", { body: "x".repeat(BODY_CACHE_MAX_ENTRY_BYTES) }), ME, ME, NOW)).toBeNull();
  });
  it("正しいものは読み戻し、版・持ち主・アカウント・ID・古さ・形が合わないものは使わない（大文字小文字は同じ扱い）", () => {
    const e = toBodyEntry(full("a1"), ME, ME, NOW)!;
    expect(readBodyEntry(e, "ME@Example.com", ME, "a1", NOW)?.email.body).toBe("本文 a1");
    expect(readBodyEntry({ ...e, v: 0 }, ME, ME, "a1", NOW)).toBeNull();
    expect(readBodyEntry(e, "other@example.com", ME, "a1", NOW)).toBeNull();
    expect(readBodyEntry(e, ME, B, "a1", NOW)).toBeNull();
    expect(readBodyEntry(e, ME, ME, "zz", NOW)).toBeNull();
    expect(readBodyEntry(e, ME, ME, "a1", NOW + BODY_CACHE_MAX_AGE_MS + 1)).toBeNull();
    expect(readBodyEntry({ ...e, email: { ...e.email, body: 3 } }, ME, ME, "a1", NOW)).toBeNull();
    expect(readBodyEntry({ ...e, email: { ...e.email, labelIds: "x" } }, ME, ME, "a1", NOW)).toBeNull();
    expect(readBodyEntry(null, ME, ME, "a1", NOW)).toBeNull();
    expect(readBodyEntry("x", ME, ME, "a1", NOW)).toBeNull();
    expect(BODY_CACHE_VERSION).toBe(2);
  });
  it("壊れたリンク・添付は捨て、ほかは読む", () => {
    const e = toBodyEntry(full("a1"), ME, ME, NOW)!;
    const broken = { ...e, email: { ...e.email, htmlLinks: [null, { text: "t" }, { text: "ok", href: "https://e.com" }], attachments: [{ size: 1 }, 3, { filename: "f" }] } };
    const r = readBodyEntry(broken, ME, ME, "a1", NOW)!;
    expect(r.email.htmlLinks).toEqual([{ text: "ok", href: "https://e.com" }]);
    expect(r.email.attachments).toEqual([{ filename: "f", mimeType: "application/octet-stream", size: 0, attachmentId: undefined }]);
  });
});

describe("applyCachedBody", () => {
  it("本文・リンク・添付は置いたもの、ラベルはいまの一覧のもの（古いラベルで上書きしない）。partial を外す", () => {
    const cached = toBodyEntry(full("a1", { labelIds: ["INBOX", "UNREAD"] }), ME, ME, NOW)!.email;
    const current: Email = { ...full("a1", { body: "冒頭", labelIds: ["INBOX", "TRASH"], partial: true, attachments: undefined, hasHtml: undefined, htmlLinks: undefined }) };
    const merged = applyCachedBody(current, cached);
    expect(merged).toMatchObject({ body: "本文 a1", labelIds: ["INBOX", "TRASH"], hasHtml: true, accountId: ME });
    expect(merged.partial).toBeUndefined();
    expect(merged.attachments).toHaveLength(1);
  });
});

describe("planBodyPrune", () => {
  const it0 = (u: number, s: number, o = ME, a = ME) => ({ u, s, o, a });
  it("件数の上限を超えたら、使った時刻の古いものから捨てる", () => {
    const items = { k1: it0(100, 1), k2: it0(300, 1), k3: it0(200, 1) };
    expect(planBodyPrune(items, { owner: null, accounts: null, now: 400, maxEntries: 2 })).toEqual(["k1"]);
  });
  it("総量の上限を超えたら、新しいほうから足していき、超えた分（古いもの）を捨てる", () => {
    const items = { k1: it0(100, 60), k2: it0(300, 60), k3: it0(200, 60) };
    expect(planBodyPrune(items, { owner: null, accounts: null, now: 400, maxBytes: 130 })).toEqual(["k1"]);
  });
  it("持ち主・アカウントが合わない／古いものも捨てる", () => {
    const items = { a: it0(NOW, 1), b: it0(NOW, 1, "x@example.com"), c: it0(NOW, 1, ME, B), d: it0(NOW - BODY_CACHE_MAX_AGE_MS - 1, 1) };
    expect(planBodyPrune(items, { owner: ME, accounts: [ME], now: NOW }).sort()).toEqual(["b", "c", "d"]);
  });
});

describe("保存・復元・削除（保存先を差し替えて確かめる）", () => {
  it("保存して、アカウント別に読み戻せる。持ち主が違えば使わず消す", async () => {
    const s = memStore();
    await saveBodies(ME, ME, [full("a1"), full("a2"), full("b1", { accountId: B })], s, NOW);
    const got = await readBodies(ME, ME, ["a1", "a2", "b1", "zz"], s, NOW + 1000);
    expect([...got.keys()].sort()).toEqual(["a1", "a2"]);
    expect([...(await readBodies(ME, B, ["b1"], s, NOW)).keys()]).toEqual(["b1"]);
    expect((await readBodies("other@example.com", ME, ["a1"], s, NOW)).size).toBe(0);
    expect([...s.data.keys()]).not.toContain(`${ME}|a1`);
  });
  it("保存の上限を超えたら古いものから消える（件数）", async () => {
    const s = memStore();
    for (let i = 0; i < 3; i++) await saveBodies(ME, ME, [full(`m${i}`)], s, NOW + i * 1000);
    await pruneBodyCaches(ME, [ME], s, NOW + 5000);
    expect((await readBodies(ME, ME, ["m0", "m1", "m2"], s, NOW + 5000)).size).toBe(3);
  });
  it("削除を知ったメールは消え、復活しない", async () => {
    const s = memStore();
    await saveBodies(ME, ME, [full("a1"), full("a2")], s, NOW);
    await removeBodies(ME, ["a1"], s);
    expect([...(await readBodies(ME, ME, ["a1", "a2"], s, NOW)).keys()]).toEqual(["a2"]);
  });
  it("起動時の掃除：ログインしていないアカウントの分と、索引に無い残りを消す", async () => {
    const s = memStore();
    await saveBodies(ME, ME, [full("a1"), full("b1", { accountId: B })], s, NOW);
    s.data.set(`${ME}|orphan`, { stray: true });
    await pruneBodyCaches(ME, [ME], s, NOW);
    expect([...s.data.keys()].filter(k => k !== "__index__")).toEqual([`${ME}|a1`]);
  });
  it("アカウントのログアウトでそのアカウントの分だけ、ログアウトですべて消す", async () => {
    const s = memStore();
    await saveBodies(ME, ME, [full("a1"), full("b1", { accountId: B })], s, NOW);
    await removeAccountBodyCache(B, s);
    expect([...(await readBodies(ME, ME, ["a1"], s, NOW)).keys()]).toEqual(["a1"]);
    expect((await readBodies(ME, B, ["b1"], s, NOW)).size).toBe(0);
    await clearBodyCaches(s);
    expect(s.data.size).toBe(0);
  });
  it("保存先が壊れて例外を出しても、止まらず空で返す", async () => {
    const bad: BodyStore = { getItem: async () => { throw new Error("x"); }, setItem: async () => { throw new Error("x"); }, removeItem: async () => { throw new Error("x"); }, keys: async () => { throw new Error("x"); }, clear: async () => { throw new Error("x"); } };
    await expect(saveBodies(ME, ME, [full("a1")], bad, NOW)).resolves.toBeUndefined();
    expect((await readBodies(ME, ME, ["a1"], bad, NOW)).size).toBe(0);
    await expect(removeBodies(ME, ["a1"], bad)).resolves.toBeUndefined();
    await expect(pruneBodyCaches(ME, [ME], bad, NOW)).resolves.toBeUndefined();
    await expect(removeAccountBodyCache(ME, bad)).resolves.toBeUndefined();
    await expect(clearBodyCaches(bad)).resolves.toBeUndefined();
  });
});
