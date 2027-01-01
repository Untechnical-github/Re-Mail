// 一覧の端末キャッシュ（README §8.7・§13.1）。前回の一覧を IndexedDB にアカウントごとに置き、次に開いたときはそれをすぐ出して、
// 裏で Gmail の差分（history）だけを取る。置くのは**本文を除いたメタデータ**（ヘッダー・冒頭〔snippet〕・ラベル・添付の一覧）だけで、
// 本文・HTML のリンクは置かない（チャットを開いたときに取り直す。端末に残る個人情報を少なくするため）。
// ログアウト・アカウントのログアウト・別の人のログインで消す（deviceData.ts）。読めない・壊れた値は捨てて、いつもどおり取る（止めない）
import localforage from "localforage";
import type { Email, EmailAttachment } from "../types/email";
import { cleanseBody } from "./messageParse";
import { MAX_UNSUBSCRIBE_LENGTH } from "./unsubscribe";
import { compareNewestFirst } from "./mailOrder";
import { isInVisibleBoxes, DEFAULT_VISIBLE_BOXES } from "./visibleBoxes";

// 2：添付の一覧の判定を変えた（2026-12-31。本文 html・招待 ics・名前なし添付）。一覧に残る古い添付の一覧を使わず、取り直す
export const MAIL_LIST_CACHE_VERSION = 2;
// 1アカウントで置く数（新しい順）。起動時に出す一覧（合計100件をアカウントで分ける）と、続きを少し読んだ分が入る数
export const MAIL_LIST_CACHE_MAX = 300;
// これより古いキャッシュは使わない（Gmail の history は古いと取れなくなり、どのみち取り直しになるため）
export const MAIL_LIST_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// 1通の文字の項目の長さの上限（壊れた値で画面を固めない）
const FIELD_MAX = 4000;

export type MailListCacheEntry = {
  v: typeof MAIL_LIST_CACHE_VERSION;
  // 保存したときのログインのアカウント（この端末の持ち主。違う人のものは使わない）
  owner: string;
  account: string;
  savedAt: number;
  // この一覧がどこまでの変化を反映しているか（Gmail の historyId）。次はここからの差分を取る
  historyId: string;
  emails: Email[];
};

const accountKey = (account: string) => account.trim().toLowerCase();

let storeInstance: LocalForage | null = null;
function store(): LocalForage {
  if (!storeInstance) storeInstance = localforage.createInstance({ name: "remail", storeName: "mail_list_v1" });
  return storeInstance;
}

// 端末に置く形にする：本文と HTML のリンクを外し、本文の欄は冒頭を整えたものにして partial を付ける
export function toCachedEmail(e: Email): Email {
  const out: Email = {
    id: e.id, threadId: e.threadId, subject: e.subject, from: e.from, to: e.to, date: e.date,
    body: cleanseBody(e.snippet || "", !!e.isForward), snippet: e.snippet || "", labelIds: e.labelIds || [], partial: true,
  };
  if (e.cc) out.cc = e.cc;
  if (e.bcc) out.bcc = e.bcc;
  if (e.replyTo) out.replyTo = e.replyTo;
  if (e.deliveredTo) out.deliveredTo = e.deliveredTo;
  if (typeof e.internalDate === "number") out.internalDate = e.internalDate;
  if (typeof e.receivedAt === "number") out.receivedAt = e.receivedAt;
  if (e.attachments?.length) out.attachments = e.attachments.map(a => ({ filename: a.filename, mimeType: a.mimeType, size: a.size, attachmentId: a.attachmentId }));
  if (e.hasAttachment) out.hasAttachment = true;
  if (e.messageIdHeader) out.messageIdHeader = e.messageIdHeader;
  if (e.references) out.references = e.references;
  if (e.inReplyTo) out.inReplyTo = e.inReplyTo;
  if (e.isForward) out.isForward = true;
  if (e.hasHtml) out.hasHtml = true;
  if (typeof e.listId === "string") out.listId = e.listId;
  if (e.listUnsubscribe) { out.listUnsubscribe = e.listUnsubscribe; if (e.oneClick) out.oneClick = true; }
  if (e.accountId) out.accountId = e.accountId;
  return out;
}

// 端末に置く枠の配分（合計は MAIL_LIST_CACHE_MAX のまま）。受信箱・送信済みを主にしつつ、
// アーカイブ・迷惑メール・ゴミ箱・印（スター・重要・カテゴリ・ラベル）のタブで取った分も残し、
// 次にそのタブを開いたときすぐ出せるようにする。枠が余れば受信箱・送信済みで埋める
const CACHE_BUCKET_CAPS = { main: 180, archive: 30, spam: 20, trash: 20, marked: 50 } as const;
type CacheBucket = keyof typeof CACHE_BUCKET_CAPS;
function cacheBucketOf(e: Email): CacheBucket {
  const labels = e.labelIds || [];
  if (labels.includes("TRASH")) return "trash";
  if (labels.includes("SPAM")) return "spam";
  if (!isInVisibleBoxes(e, DEFAULT_VISIBLE_BOXES)) return "archive";
  // スター・重要・未読・添付・カテゴリ・ユーザーラベルのタブに出るものは、受信箱の新しいメールに押し出されないよう別枠
  if (e.hasAttachment || e.attachments?.length || labels.some(l => l === "STARRED" || l === "IMPORTANT" || l === "UNREAD" || l.startsWith("CATEGORY_") || /^Label_[0-9]+$/.test(l))) return "marked";
  return "main";
}

// そのアカウントの一覧から、端末に置くものを選ぶ：送った直後の仮のメール・下書きを除き、
// 場所・印ごとの枠の中で新しい順に上限まで
export function selectEmailsToCache(emails: Email[], account: string, defaultAccount: string): Email[] {
  const target = accountKey(account);
  const sorted = emails
    .filter(e => accountKey(e.accountId || defaultAccount) === target && !e.id.startsWith("fake-") && !(e.labelIds || []).includes("DRAFT"))
    .sort(compareNewestFirst);
  const picked: Email[] = [];
  const pickedIds = new Set<string>();
  const take = (bucket: CacheBucket, cap: number) => {
    let n = 0;
    for (const e of sorted) {
      if (n >= cap || picked.length >= MAIL_LIST_CACHE_MAX) break;
      if (pickedIds.has(e.id) || cacheBucketOf(e) !== bucket) continue;
      picked.push(e); pickedIds.add(e.id); n++;
    }
  };
  (Object.keys(CACHE_BUCKET_CAPS) as CacheBucket[]).forEach(b => take(b, CACHE_BUCKET_CAPS[b]));
  // 余った枠は新しい順に埋める（受信箱・送信済みが少ないアカウントでも上限まで使える）
  for (const e of sorted) {
    if (picked.length >= MAIL_LIST_CACHE_MAX) break;
    if (!pickedIds.has(e.id)) { picked.push(e); pickedIds.add(e.id); }
  }
  return picked
    .sort(compareNewestFirst)
    .map(e => toCachedEmail({ ...e, accountId: e.accountId || defaultAccount }));
}

const str = (v: unknown, max = FIELD_MAX): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

// 読み戻した1通を確かめる。足りない・壊れたものは捨てる
function readCachedEmail(v: unknown, account: string): Email | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = str(o.id, 64);
  if (!id || !/^[0-9a-zA-Z]+$/.test(id)) return null;
  const labelIds = Array.isArray(o.labelIds) ? o.labelIds.filter((l): l is string => typeof l === "string").slice(0, 100) : null;
  if (!labelIds) return null;
  const e: Email = {
    id, threadId: str(o.threadId, 64) || id, subject: str(o.subject) ?? "", from: str(o.from) ?? "", to: str(o.to) ?? "", date: str(o.date, 200) ?? "",
    body: str(o.body) ?? "", snippet: str(o.snippet) ?? "", labelIds, partial: true, accountId: account,
  };
  const cc = str(o.cc), bcc = str(o.bcc), replyTo = str(o.replyTo), deliveredTo = str(o.deliveredTo);
  const messageIdHeader = str(o.messageIdHeader), references = str(o.references), inReplyTo = str(o.inReplyTo);
  if (cc) e.cc = cc;
  if (bcc) e.bcc = bcc;
  if (replyTo) e.replyTo = replyTo;
  if (deliveredTo) e.deliveredTo = deliveredTo;
  if (messageIdHeader) e.messageIdHeader = messageIdHeader;
  if (references) e.references = references;
  if (inReplyTo) e.inReplyTo = inReplyTo;
  const internalDate = num(o.internalDate);
  if (internalDate !== undefined) e.internalDate = internalDate;
  const receivedAt = num(o.receivedAt);
  if (receivedAt !== undefined) e.receivedAt = receivedAt;
  if (o.isForward === true) e.isForward = true;
  if (o.hasHtml === true) e.hasHtml = true;
  // "" は「List-Id が無いと分かっている」
  const listId = str(o.listId, 320);
  if (listId !== undefined) e.listId = listId;
  const listUnsubscribe = str(o.listUnsubscribe, MAX_UNSUBSCRIBE_LENGTH);
  if (listUnsubscribe) { e.listUnsubscribe = listUnsubscribe; if (o.oneClick === true) e.oneClick = true; }
  if (Array.isArray(o.attachments)) {
    const atts: EmailAttachment[] = [];
    for (const a of o.attachments.slice(0, 100)) {
      if (!a || typeof a !== "object") continue;
      const r = a as Record<string, unknown>;
      const filename = str(r.filename, 500);
      if (!filename) continue;
      atts.push({ filename, mimeType: str(r.mimeType, 200) || "application/octet-stream", size: num(r.size) || 0, attachmentId: str(r.attachmentId, 2000) });
    }
    if (atts.length) e.attachments = atts;
  }
  if (o.hasAttachment === true) e.hasAttachment = true;
  return e;
}

// 読み戻したキャッシュを確かめる。版・持ち主・アカウント・古さ・historyId が合わないものは使わない（null）
export function readCacheEntry(v: unknown, owner: string, account: string, now: number): MailListCacheEntry | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.v !== MAIL_LIST_CACHE_VERSION) return null;
  if (typeof o.owner !== "string" || accountKey(o.owner) !== accountKey(owner)) return null;
  if (typeof o.account !== "string" || accountKey(o.account) !== accountKey(account)) return null;
  const savedAt = num(o.savedAt);
  if (savedAt === undefined || savedAt > now + 60_000 || now - savedAt > MAIL_LIST_CACHE_MAX_AGE_MS) return null;
  if (typeof o.historyId !== "string" || !/^\d{1,20}$/.test(o.historyId)) return null;
  if (!Array.isArray(o.emails)) return null;
  const emails: Email[] = [];
  const seen = new Set<string>();
  for (const raw of o.emails.slice(0, MAIL_LIST_CACHE_MAX)) {
    const e = readCachedEmail(raw, account);
    if (e && !seen.has(e.id)) { seen.add(e.id); emails.push(e); }
  }
  if (emails.length === 0) return null;
  return { v: MAIL_LIST_CACHE_VERSION, owner, account, savedAt, historyId: o.historyId, emails };
}

// 使えるキャッシュを読む（アカウントごと）。読めない環境・壊れた値は無かったことにする
export async function readMailListCaches(owner: string, accounts: string[], now = Date.now()): Promise<Record<string, MailListCacheEntry>> {
  const out: Record<string, MailListCacheEntry> = {};
  await Promise.all(accounts.map(async (account) => {
    try {
      const entry = readCacheEntry(await store().getItem(accountKey(account)), owner, account, now);
      if (entry) out[account] = entry;
    } catch { /* 読めなければ、いつもどおり Gmail から取る */ }
  }));
  return out;
}

export async function saveMailListCache(owner: string, account: string, historyId: string, emails: Email[], defaultAccount: string): Promise<void> {
  const list = selectEmailsToCache(emails, account, defaultAccount);
  if (list.length === 0 || !/^\d{1,20}$/.test(historyId)) return;
  const entry: MailListCacheEntry = { v: MAIL_LIST_CACHE_VERSION, owner: accountKey(owner), account: accountKey(account), savedAt: Date.now(), historyId, emails: list };
  try { await store().setItem(accountKey(account), entry); } catch { /* 保存できなくても動作は続ける（次回は Gmail から取る） */ }
}

// ログインしているアカウント以外（ほかの端末で連携を解除したなど）の分を消す
export async function pruneMailListCaches(accounts: string[]): Promise<void> {
  try {
    const keep = new Set(accounts.map(accountKey));
    const keys = await store().keys();
    await Promise.all(keys.filter(k => !keep.has(k)).map(k => store().removeItem(k)));
  } catch { /* 使えない環境では何も残っていない */ }
}

export async function removeAccountMailListCache(account: string): Promise<void> {
  try { await store().removeItem(accountKey(account)); } catch { /* 同上 */ }
}

export async function clearMailListCaches(): Promise<void> {
  try { await store().clear(); } catch { /* 同上 */ }
}
