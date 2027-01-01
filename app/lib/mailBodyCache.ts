// 本文の端末キャッシュ（README §8.7・§11.1）。本文を取ったメールを IndexedDB に置き、次にチャットを開いたとき・再読み込みのあとに、
// Gmail へ取りに行かずに全文を出す。サーバー（D1 など）には置かない。添付ファイルの中身は置かない（添付の一覧の情報だけを本文と一緒に持つ）。
// 一覧のキャッシュ（mailListCache.ts）と同じ決まり：アカウント別・持ち主（この端末のログイン）が違う／形式が古い／壊れているものは使わない・
// ログアウト・アカウントのログアウト・別の人のログインで消す（deviceData.ts）・ログインしていないアカウントの分は起動時に消す。
// ラベルは変わりうるので置いたものは使わず、いまの一覧のラベルと組み合わせる（本文は変わらない前提）。削除を知ったら消す。
// 容量は件数と総量の両方に上限を置き、使っていない古いものから捨てる（planBodyPrune）
import localforage from "localforage";
import type { Email, EmailAttachment } from "../types/email";
import { INVITE_PARSE_VERSION, readInvite } from "./calendarInvite";
import { MAX_UNSUBSCRIBE_LENGTH } from "./unsubscribe";

// 2：招待の有無（hasCalendar）・リンクの有無（hasLink）・大きさ・List-Id も置く（1 の本文は使わず、次に要るとき取り直す）。
// 予定のカード（invite。2026-12-31）は版を上げずに足した：招待のあるメールは、招待の読み方の版（iv。INVITE_PARSE_VERSION）が
// 今と違うもの（invite の無い古いものも）だけを使わず取り直す（ほかの本文は捨てない）
// 3：本文 html・招待 ics・名前なし添付の判定を変えた（2026-12-31）。それより前に取ったメールは添付の一覧が古く、html が添付に出続けるため、
// 2 の本文は使わず、次に開くとき取り直す（現在の判定＝Gmail と同じになる）
export const BODY_CACHE_VERSION = 3;
// 置く数と総量（JSON の文字数の合計）の上限。超えたら、最後に使った時刻の古いものから捨てる
export const BODY_CACHE_MAX_ENTRIES = 400;
export const BODY_CACHE_MAX_BYTES = 16 * 1024 * 1024;
// 1通がこの大きさ（JSON の文字数）を超えるものは置かない（巨大な1通で上限を使い切らないため）
export const BODY_CACHE_MAX_ENTRY_BYTES = 512 * 1024;
// 最後に使ってからこれを過ぎたものは使わない・捨てる
export const BODY_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// 使った時刻の書き直しは、前の記録からこれ以上たったときだけ（読むたびに書かない）
const TOUCH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FIELD_MAX = 4000;
// 本文の文字数の上限（messageParse.ts の整形する本文の上限＋省略の注記）
const BODY_MAX = 310_000;
const LINKS_MAX = 300;
const ATTACHMENTS_MAX = 100;

export type BodyCacheEntry = {
  v: typeof BODY_CACHE_VERSION;
  owner: string;
  account: string;
  // 置いた時刻・最後に使った時刻
  savedAt: number;
  usedAt: number;
  // 招待の読み方の版（招待のあるメールだけ）
  iv?: number;
  email: Email;
};
type IndexItem = { u: number; s: number; o: string; a: string };
type Index = { v: typeof BODY_CACHE_VERSION; items: Record<string, IndexItem> };

// 保存先（テストでは差し替える）
export type BodyStore = {
  getItem<T>(key: string): Promise<T | null>;
  setItem<T>(key: string, value: T): Promise<unknown>;
  removeItem(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
};

const accountKey = (a: string) => a.trim().toLowerCase();
const entryKey = (account: string, id: string) => `${accountKey(account)}|${id}`;
const INDEX_KEY = "__index__";

let defaultStore: BodyStore | null = null;
function store(): BodyStore {
  if (!defaultStore) defaultStore = localforage.createInstance({ name: "remail", storeName: "mail_body_v1" }) as unknown as BodyStore;
  return defaultStore;
}

// 置く形：本文・本文から取ったリンク・添付の一覧・ヘッダーの項目。本文を取った（partial でない）メールだけ。ラベルは置くが使わない
export function toBodyEntry(e: Email, owner: string, account: string, now: number): BodyCacheEntry | null {
  if (e.partial || e.id.startsWith("fake-") || (e.labelIds || []).includes("DRAFT")) return null;
  const email: Email = {
    id: e.id, threadId: e.threadId, subject: e.subject, from: e.from, to: e.to, date: e.date,
    body: e.body, snippet: e.snippet || "", labelIds: e.labelIds || [],
  };
  const optional: (keyof Email)[] = ["cc", "bcc", "replyTo", "deliveredTo", "messageIdHeader", "references", "inReplyTo"];
  for (const k of optional) { const v = e[k]; if (typeof v === "string" && v) (email as Record<string, unknown>)[k] = v; }
  if (typeof e.internalDate === "number") email.internalDate = e.internalDate;
  if (typeof e.receivedAt === "number") email.receivedAt = e.receivedAt;
  if (e.isForward) email.isForward = true;
  if (e.hasHtml !== undefined) email.hasHtml = !!e.hasHtml;
  if (e.hasCalendar !== undefined) email.hasCalendar = e.hasCalendar;
  if (e.invite !== undefined) email.invite = e.invite;
  if (e.hasLink !== undefined) email.hasLink = e.hasLink;
  if (typeof e.listId === "string") email.listId = e.listId;
  if (e.listUnsubscribe) { email.listUnsubscribe = e.listUnsubscribe; if (e.oneClick) email.oneClick = true; }
  if (e.htmlLinks) email.htmlLinks = e.htmlLinks.slice(0, LINKS_MAX).map(l => ({ text: l.text, href: l.href }));
  if (e.attachments) email.attachments = e.attachments.slice(0, ATTACHMENTS_MAX).map(a => ({ filename: a.filename, mimeType: a.mimeType, size: a.size, attachmentId: a.attachmentId }));
  const entry: BodyCacheEntry = { v: BODY_CACHE_VERSION, owner: accountKey(owner), account: accountKey(account), savedAt: now, usedAt: now, ...(e.hasCalendar ? { iv: INVITE_PARSE_VERSION } : {}), email };
  return entrySize(entry) > BODY_CACHE_MAX_ENTRY_BYTES ? null : entry;
}

export function entrySize(entry: BodyCacheEntry): number {
  return JSON.stringify(entry).length;
}

const str = (v: unknown, max = FIELD_MAX): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

// 読み戻した1通を確かめる。版・持ち主・アカウント・古さ・形が合わないものは使わない（null）
export function readBodyEntry(v: unknown, owner: string, account: string, id: string, now: number): BodyCacheEntry | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.v !== BODY_CACHE_VERSION) return null;
  if (typeof o.owner !== "string" || o.owner !== accountKey(owner)) return null;
  if (typeof o.account !== "string" || o.account !== accountKey(account)) return null;
  const savedAt = num(o.savedAt);
  const usedAt = num(o.usedAt);
  if (savedAt === undefined || usedAt === undefined || usedAt > now + 60_000 || now - usedAt > BODY_CACHE_MAX_AGE_MS) return null;
  const m = o.email;
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (r.id !== id || typeof r.body !== "string" || !Array.isArray(r.labelIds)) return null;
  const email: Email = {
    id, threadId: str(r.threadId, 64) || id, subject: str(r.subject) ?? "", from: str(r.from) ?? "", to: str(r.to) ?? "", date: str(r.date, 200) ?? "",
    body: r.body.slice(0, BODY_MAX), snippet: str(r.snippet) ?? "", labelIds: r.labelIds.filter((l): l is string => typeof l === "string").slice(0, 100),
    accountId: account,
  };
  for (const k of ["cc", "bcc", "replyTo", "deliveredTo", "messageIdHeader", "references", "inReplyTo"] as const) {
    const s = str(r[k]);
    if (s) email[k] = s;
  }
  const internalDate = num(r.internalDate); if (internalDate !== undefined) email.internalDate = internalDate;
  const receivedAt = num(r.receivedAt); if (receivedAt !== undefined) email.receivedAt = receivedAt;
  if (r.isForward === true) email.isForward = true;
  if (typeof r.hasHtml === "boolean") email.hasHtml = r.hasHtml;
  if (typeof r.hasCalendar === "boolean") email.hasCalendar = r.hasCalendar;
  if (r.invite === "file" || r.invite === null) email.invite = r.invite;
  else if (r.invite !== undefined) { const inv = readInvite(r.invite); if (inv) email.invite = inv; }
  // 予定のカードを足す前・読み方の版が古いときに置いた招待のメールは、カードが違うので使わず取り直す
  if (email.hasCalendar && (email.invite === undefined || o.iv !== INVITE_PARSE_VERSION)) return null;
  if (typeof r.hasLink === "boolean") email.hasLink = r.hasLink;
  const listId = str(r.listId, 320); if (listId !== undefined) email.listId = listId;
  const listUnsubscribe = str(r.listUnsubscribe, MAX_UNSUBSCRIBE_LENGTH);
  if (listUnsubscribe) { email.listUnsubscribe = listUnsubscribe; if (r.oneClick === true) email.oneClick = true; }
  if (Array.isArray(r.htmlLinks)) {
    email.htmlLinks = r.htmlLinks.slice(0, LINKS_MAX).flatMap(l => {
      const x = l as Record<string, unknown> | null;
      const text = str(x?.text, 1000), href = str(x?.href, 4000);
      return text !== undefined && href ? [{ text, href }] : [];
    });
  }
  if (Array.isArray(r.attachments)) {
    const atts: EmailAttachment[] = [];
    for (const a of r.attachments.slice(0, ATTACHMENTS_MAX)) {
      const x = a as Record<string, unknown> | null;
      const filename = str(x?.filename, 500);
      if (!filename) continue;
      atts.push({ filename, mimeType: str(x?.mimeType, 200) || "application/octet-stream", size: num(x?.size) || 0, attachmentId: str(x?.attachmentId, 2000) });
    }
    email.attachments = atts;
  }
  return { v: BODY_CACHE_VERSION, owner: accountKey(owner), account: accountKey(account), savedAt, usedAt, email };
}

// キャッシュから出した本文と、いまの一覧のメール（本文なし）を組み合わせる：本文・リンク・添付は置いたもの、ラベルはいまの一覧のもの（古いラベルで上書きしない）
export function applyCachedBody(current: Email, cached: Email): Email {
  const { partial: _partial, ...rest } = current;
  void _partial;
  return { ...rest, ...cached, labelIds: current.labelIds, accountId: current.accountId ?? cached.accountId };
}

// 捨てるものを決める。持ち主・アカウントが合わない／古い／件数・総量が上限を超えたもの（使った時刻の古いものから）
export function planBodyPrune(
  items: Record<string, IndexItem>,
  opts: { owner: string | null; accounts: string[] | null; now: number; maxEntries?: number; maxBytes?: number },
): string[] {
  const maxEntries = opts.maxEntries ?? BODY_CACHE_MAX_ENTRIES;
  const maxBytes = opts.maxBytes ?? BODY_CACHE_MAX_BYTES;
  const owner = opts.owner === null ? null : accountKey(opts.owner);
  const accounts = opts.accounts ? new Set(opts.accounts.map(accountKey)) : null;
  const drop: string[] = [];
  const keep: [string, IndexItem][] = [];
  for (const [key, it] of Object.entries(items)) {
    if ((owner !== null && it.o !== owner) || (accounts && !accounts.has(it.a)) || opts.now - it.u > BODY_CACHE_MAX_AGE_MS) drop.push(key);
    else keep.push([key, it]);
  }
  keep.sort((a, b) => b[1].u - a[1].u);
  let count = 0, bytes = 0;
  for (const [key, it] of keep) {
    count += 1; bytes += it.s;
    if (count > maxEntries || bytes > maxBytes) drop.push(key);
  }
  return drop;
}

// 索引（置いたものの使った時刻・大きさ）を書き換える処理は、1つずつ順に行う（同時に書き換えて取りこぼさないため）
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

async function readIndex(s: BodyStore): Promise<Index> {
  const raw = await s.getItem<Index>(INDEX_KEY);
  if (raw && raw.v === BODY_CACHE_VERSION && raw.items && typeof raw.items === "object") return raw;
  return { v: BODY_CACHE_VERSION, items: {} };
}

// 本文を取ったメールを置く（アカウントごと。owner はこの端末の持ち主のログイン）。置けなくても動作は続ける
export function saveBodies(owner: string, defaultAccount: string, emails: Email[], s: BodyStore = store(), now = Date.now()): Promise<void> {
  return serialize(async () => {
    try {
      const index = await readIndex(s);
      for (const e of emails) {
        const account = e.accountId || defaultAccount;
        const entry = toBodyEntry(e, owner, account, now);
        if (!entry) continue;
        const key = entryKey(account, e.id);
        await s.setItem(key, entry);
        index.items[key] = { u: now, s: entrySize(entry), o: entry.owner, a: entry.account };
      }
      for (const key of planBodyPrune(index.items, { owner: null, accounts: null, now })) {
        delete index.items[key];
        await s.removeItem(key);
      }
      await s.setItem(INDEX_KEY, index);
    } catch { /* 置けなくても、次は Gmail から取る */ }
  });
}

// 置いてある本文を読む（そのアカウントの ids のうち、使えるもの）。使ったら使った時刻を新しくする（1日に1回まで）
export function readBodies(owner: string, account: string, ids: string[], s: BodyStore = store(), now = Date.now()): Promise<Map<string, Email>> {
  return serialize(async () => {
    const out = new Map<string, Email>();
    try {
      const index = await readIndex(s);
      let touched = false;
      for (const id of ids.slice(0, 500)) {
        const key = entryKey(account, id);
        if (!index.items[key]) continue;
        const raw = await s.getItem<unknown>(key);
        const entry = readBodyEntry(raw, owner, account, id, now);
        if (!entry) { delete index.items[key]; await s.removeItem(key); touched = true; continue; }
        out.set(id, entry.email);
        const it = index.items[key];
        if (now - it.u > TOUCH_INTERVAL_MS) { it.u = now; await s.setItem(key, { ...entry, usedAt: now }); touched = true; }
      }
      if (touched) await s.setItem(INDEX_KEY, index);
    } catch { /* 読めなければ Gmail から取る */ }
    return out;
  });
}

// 削除を知ったメールを消す（差分の deleted・Gmail に無かったメール）
export function removeBodies(account: string, ids: string[], s: BodyStore = store()): Promise<void> {
  return serialize(async () => {
    try {
      const index = await readIndex(s);
      for (const id of ids) {
        const key = entryKey(account, id);
        if (!index.items[key]) continue;
        delete index.items[key];
        await s.removeItem(key);
      }
      await s.setItem(INDEX_KEY, index);
    } catch { /* 同上 */ }
  });
}

// 起動時：ログインしていないアカウントの分・持ち主が違う分・古い分・上限を超えた分を消す
export function pruneBodyCaches(owner: string, accounts: string[], s: BodyStore = store(), now = Date.now()): Promise<void> {
  return serialize(async () => {
    try {
      const index = await readIndex(s);
      const known = new Set(Object.keys(index.items));
      for (const key of planBodyPrune(index.items, { owner, accounts, now })) { delete index.items[key]; await s.removeItem(key); }
      // 索引に無いもの（書き込みの途中で止まった残り）も消す
      for (const key of await s.keys()) if (key !== INDEX_KEY && !known.has(key)) await s.removeItem(key);
      await s.setItem(INDEX_KEY, index);
    } catch { /* 同上 */ }
  });
}

export function removeAccountBodyCache(account: string, s: BodyStore = store()): Promise<void> {
  return serialize(async () => {
    try {
      const prefix = `${accountKey(account)}|`;
      for (const key of await s.keys()) if (key.startsWith(prefix)) await s.removeItem(key);
      const index = await readIndex(s);
      for (const key of Object.keys(index.items)) if (key.startsWith(prefix)) delete index.items[key];
      await s.setItem(INDEX_KEY, index);
    } catch { /* 同上 */ }
  });
}

export function clearBodyCaches(s: BodyStore = store()): Promise<void> {
  return serialize(async () => { try { await s.clear(); } catch { /* 同上 */ } });
}
