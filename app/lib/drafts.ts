// 入力中の返信（本文・件名・返信元・宛先・添付）を、チャットごとに端末の IndexedDB に置いておく。
// 送信の失敗・通信断・再読み込み・チャットの切り替えで入力を失わないため（絶対ルール3）。
// キーはチャットの複合キー（アカウント＋相手）なので、連携解除・ログアウトでアカウントごとに消せる
import localforage from "localforage";
import type { Email } from "../types/email";
import { decodeRoomKey } from "./roomKey";
import { normalizeRecipients, recipientsKey, type ComposeRecipient } from "./composeRecipients";
import { isComposeBodyEmpty, textToComposeHtml, COMPOSE_LIMITS } from "./composeHtml";
import { readGmailLink, type GmailDraftLink } from "./gmailDrafts";
import { EMPTY_STASH, readStash, stashItemOf, type StashState, type StashView } from "./draftStash";

// 本文中の画像（cid: で参照する。中身は base64）
export type DraftImage = { cid: string; filename: string; mimeType: string; size: number; data: string };

export type ComposeDraft = {
  subject: string;
  // 入力欄の HTML（整えたもの。本文・引用・署名を1つの HTML のまま持つ。本文中の画像は cid:）
  html: string;
  images?: DraftImage[];
  // 最後に入れた署名（手で書き換えたかを見分けるため）
  insertedSignature?: string | null;
  replyToMessage: Email | null;
  attachments: { filename: string; mimeType: string; size: number; data: string; fromDraft?: boolean; forwardFrom?: string }[];
  // 入力中の宛先。null は「既定（開いているチャットの相手を To に1人）」のまま。
  // recipientsBase は返信元を選んで置き換えたときの内容（自分で変えたかどうかの判定に使う。null は既定）
  recipients?: ComposeRecipient[] | null;
  recipientsBase?: ComposeRecipient[] | null;
  // 最後に入力を変えた時刻（localUpdatedAt）
  updatedAt: number;
  // Gmail の下書きとの同期の状態（下書き ID など。中身は持たない）。無ければまだ Gmail に保存していない
  gmail?: GmailDraftLink;
};

const store = localforage.createInstance({ name: "remail", storeName: "drafts" });
// 転送で入れ替えた書きかけ（draftStash.ts。キーは下書きと同じチャットの複合キー）
const stashStore = localforage.createInstance({ name: "remail", storeName: "draftStash" });

// 同じチャットの下書きへの書き込み（保存・同期の状態の書き換え・削除）は、呼んだ順に1つずつ行う。
// 読んでから書く処理のあいだに別の書き込みが入って、新しい入力や消した下書きを古い値で書き戻さないため
const roomLocks = new Map<string, Promise<unknown>>();
function inRoomOrder<T>(room: string, fn: () => Promise<T>): Promise<T> {
  const prev = roomLocks.get(room) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => {});
  roomLocks.set(room, tail);
  void tail.then(() => { if (roomLocks.get(room) === tail) roomLocks.delete(room); });
  return next;
}

// 署名・引用を除いた本文に、文字・画像・表があるか
const hasBody = (html: string) => !!html && !isComposeBodyEmpty(html);

// room を渡すと、宛先が既定と同じ顔ぶれ・役割（保存された値が既定と同じ）なら変えていないものとして空に含める
// （2026-12-23 本人指示。空の下書きは端末の保存も Gmail の下書きも消す）
export function isEmptyDraft(d: Pick<ComposeDraft, "subject" | "html" | "replyToMessage" | "attachments" | "recipients">, room?: string): boolean {
  return !d.subject.trim() && !hasBody(d.html) && !d.replyToMessage && d.attachments.length === 0 && isDefaultRecipients(d.recipients, room);
}

// 本文・件名・返信元・添付のどれかがあるか（宛先を変えただけの下書きは含めない）。
// 新しいチャットを一覧に残すかの判断に使う（書いた内容が無く、やり取りも無ければチャットは片付ける）
export function hasDraftContent(d: Pick<ComposeDraft, "subject" | "html" | "replyToMessage" | "attachments">): boolean {
  return !!d.subject.trim() || hasBody(d.html) || !!d.replyToMessage || d.attachments.length > 0;
}

// チャットの既定の宛先（相手を To に1人、グループはメンバー全員）。useMailApp が登録する。無ければ「既定との比較」はしない
let defaultRecipientsOf: ((room: string) => ComposeRecipient[]) | null = null;
export function setDefaultRecipientsResolver(fn: ((room: string) => ComposeRecipient[]) | null): void {
  defaultRecipientsOf = fn;
}

// 宛先が既定のまま（null か、room の既定と同じ顔ぶれ・役割）か。既定が分からない（room なし・未登録）ときは null だけが既定
export function isDefaultRecipients(recipients: ComposeRecipient[] | null | undefined, room?: string): boolean {
  if (!recipients) return true;
  if (!room || !defaultRecipientsOf) return false;
  return recipientsKey(recipients) === recipientsKey(defaultRecipientsOf(room));
}

// 下書きとして画面に出す（一覧の下書きの数・下書きタブ・下書きを選ぶ）か：件名か本文（署名・引用を除く）が書いてある、
// または宛先を既定から変えた・返信元を選んだ。添付だけの下書きは出さない
// （2026-12-19 本人指示。宛先・返信元の変更だけでも下書き扱いにしたのは 2026-12-21 本人指示。
// 保存された宛先が既定と同じ顔ぶれ・役割のときは変えていないので出さない。同日の不具合修正。room を渡したときだけ既定と比べる）。
// 返信元を選んで置き換えた宛先（recipientsBase）が残っていても、返信元を消してあり宛先が既定と同じなら出さない（2026-12-23 本人指示。返信元を消しても下書きに残る不具合の修正。返信元があれば上で出す）。
// 端末の下書き自体は hasDraftContent の決まりのまま残す
export function hasDraftText(d: Pick<ComposeDraft, "subject" | "html"> & Partial<Pick<ComposeDraft, "recipients" | "recipientsBase" | "replyToMessage">>, room?: string): boolean {
  if (d.subject.trim() || hasBody(d.html) || d.replyToMessage) return true;
  if (!d.recipients) return false;
  if (!room || !defaultRecipientsOf) return true;
  return !isDefaultRecipients(d.recipients, room);
}

// 件名か本文のある下書き（hasDraftText）があるチャット。チャット一覧の下書きの数と下書きタブに使う（README §14.3）。
// 端末の下書きを書き換える所（保存・同期の状態の書き換え・削除）でここも合わせ、変わったら知らせる。中身は持たずチャットの複合キーだけ
let contentRooms: ReadonlySet<string> = new Set<string>();
const contentListeners = new Set<() => void>();
export function noteDraftContent(room: string, has: boolean): void {
  if (contentRooms.has(room) === has) return;
  const next = new Set(contentRooms);
  if (has) next.add(room); else next.delete(room);
  contentRooms = next;
  for (const fn of contentListeners) fn();
}
function resetDraftContent(keep: (room: string) => boolean): void {
  const next = new Set([...contentRooms].filter(keep));
  if (next.size === contentRooms.size) return;
  contentRooms = next;
  for (const fn of contentListeners) fn();
}
// 今の一覧（変わるたびに別の Set になるので、useSyncExternalStore でそのまま比べられる）
export function draftContentRooms(): ReadonlySet<string> {
  return contentRooms;
}
export function subscribeDraftContent(fn: () => void): () => void {
  contentListeners.add(fn);
  return () => { contentListeners.delete(fn); };
}
function purgeIfEmpty(room: string): Promise<void> {
  return inRoomOrder(room, async () => {
    try {
      const d = await readDraft(room);
      if (d && isEmptyDraft(d, room) && !d.gmail?.draftId) await store.removeItem(room);
    } catch { /* 消せなくても、次に保存するときに合わせる */ }
    noteDraftContent(room, false);
  });
}
// 起動時に端末の下書きを見て一覧を作る（読むのは上限まで。超えた分は保存・削除のときに合わせる）
export const DRAFT_CONTENT_SCAN_LIMIT = 500;
export async function scanDraftContent(): Promise<void> {
  let keys: string[];
  try { keys = (await store.keys()).slice(0, DRAFT_CONTENT_SCAN_LIMIT); } catch { return; }
  for (const room of keys) {
    const d = await loadDraft(room);
    // 前のバージョンで残った空の下書き（宛先が既定と同じだけ）は実体を消す。Gmail の下書きとつながっているものは同期が消す
    if (d && isEmptyDraft(d, room) && !d.gmail?.draftId && d.recipients) { await purgeIfEmpty(room); continue; }
    noteDraftContent(room, !!d && hasDraftText(d, room));
  }
}

// 端末に残っていた本文中の画像を読み戻す（形の正しくないもの・上限を超えた分は捨てる）
function readImages(v: unknown): DraftImage[] {
  if (!Array.isArray(v)) return [];
  return v.filter((i): i is DraftImage => !!i && typeof i === "object"
    && typeof (i as DraftImage).cid === "string" && /^ii_[0-9a-z]{1,24}$/.test((i as DraftImage).cid)
    && typeof (i as DraftImage).data === "string" && typeof (i as DraftImage).mimeType === "string" && /^image\/(png|jpeg|gif|webp|bmp)$/.test((i as DraftImage).mimeType)
    && typeof (i as DraftImage).size === "number" && (i as DraftImage).size <= COMPOSE_LIMITS.maxImageBytes)
    .slice(0, COMPOSE_LIMITS.maxImages)
    .map(i => ({ cid: i.cid, filename: typeof i.filename === "string" ? i.filename : "image.png", mimeType: i.mimeType, size: i.size, data: i.data }));
}

// 端末に残っていた宛先を読み戻す（壊れた値・上限を超えた分は捨てる）
function readRecipients(v: unknown): ComposeRecipient[] | null {
  return Array.isArray(v) ? normalizeRecipients(v).recipients : null;
}

// 読み出しは、そのチャットへの書き込みの途中なら終わるのを待つ（保存した直後の値を読むため）
export async function loadDraft(room: string): Promise<ComposeDraft | null> {
  const pending = roomLocks.get(room);
  if (pending) await pending;
  return readDraft(room);
}

async function readDraft(room: string): Promise<ComposeDraft | null> {
  try {
    return normalizeDraft(await store.getItem<unknown>(room));
  } catch {
    return null;
  }
}

// 端末に残っていた下書きの形を確かめて読み戻す（壊れた値は null。上限を超えた分は捨てる）
function normalizeDraft(v: unknown): ComposeDraft | null {
  try {
    const d = v as ComposeDraft & { body?: unknown };
    if (!d || typeof d !== "object") return null;
    // 古い形（文字だけの body）の下書きは、純正と同じ行の HTML にする
    const html = typeof d.html === "string" ? d.html.slice(0, COMPOSE_LIMITS.maxHtmlChars) : typeof d.body === "string" && d.body ? textToComposeHtml(d.body) : "";
    return {
      subject: typeof d.subject === "string" ? d.subject : "",
      html,
      images: readImages(d.images),
      insertedSignature: typeof d.insertedSignature === "string" ? d.insertedSignature : null,
      replyToMessage: d.replyToMessage && typeof d.replyToMessage === "object" ? d.replyToMessage : null,
      attachments: Array.isArray(d.attachments) ? d.attachments : [],
      recipients: readRecipients(d.recipients),
      recipientsBase: readRecipients(d.recipientsBase),
      updatedAt: typeof d.updatedAt === "number" ? d.updatedAt : 0,
      gmail: readGmailLink(d.gmail),
    };
  } catch {
    return null;
  }
}

// 中身が空なら消す（空の下書きを溜めない）。Gmail の下書きがまだ残っている（消す前）ときは、消すために状態だけ残す。
// gmail を渡さないときは、端末に入っている Gmail の下書きとの同期の状態をそのまま残す（外すときは EMPTY_LINK を渡す）
export function saveDraft(room: string, given: ComposeDraft): Promise<boolean> {
  return inRoomOrder(room, async () => {
  try {
    let draft = given;
    if (draft.gmail === undefined) {
      const cur = await store.getItem<{ gmail?: unknown }>(room);
      const kept = cur && typeof cur === "object" ? readGmailLink(cur.gmail) : undefined;
      if (kept) draft = { ...draft, gmail: kept };
    }
    if (isEmptyDraft(draft, room) && !draft.gmail?.draftId) await store.removeItem(room);
    else await store.setItem(room, draft);
    noteDraftContent(room, hasDraftText(draft, room));
    return true;
  } catch {
    // 端末の容量不足などで保存できなかった（呼び出し側で利用者に伝える）
    return false;
  }
  });
}

// Gmail の下書きとの同期の状態だけを書き換える（中身は今の端末の下書きのまま。保存の途中で入力が進んでいても上書きしない）。
// 中身が空で Gmail の下書きも無くなったら、端末の下書きごと消す
export function updateDraftLink(room: string, link: GmailDraftLink): Promise<void> {
  return inRoomOrder(room, async () => {
  try {
    const d = await readDraft(room);
    if (!d) return;
    const next = { ...d, gmail: link };
    if (isEmptyDraft(next, room) && !link.draftId) await store.removeItem(room);
    else await store.setItem(room, next);
    noteDraftContent(room, hasDraftText(next, room));
  } catch { /* 書けなくても、次の保存でもう一度 Gmail と合わせる */ }
  });
}

// タブを閉じるときの保存（keepalive）で、Gmail に新しい下書きを作ろうとしたチャット。結果は受け取れないので、
// 次に起動したときに同じ中身の下書きを探してから作る（二重にしない・消せなくならないため）。閉じる瞬間の IndexedDB への書き込みは
// 間に合わないことがあるので、すぐ書ける localStorage に置く（チャットの複合キーだけ。ログアウト・連携解除で消す：deviceData.ts）
export const PENDING_CREATES_KEY = "remail_draft_pending_creates";
function readPendingCreates(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_CREATES_KEY) || "[]");
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string").slice(-50) : [];
  } catch { return []; }
}
export function markPendingCreate(room: string): void {
  try { localStorage.setItem(PENDING_CREATES_KEY, JSON.stringify([...readPendingCreates().filter(k => k !== room), room].slice(-50))); } catch { /* 書けなくても次の起動で中身から探す */ }
}
export function hasPendingCreate(room: string): boolean {
  return readPendingCreates().includes(room);
}
export function clearPendingCreate(room: string): void {
  const list = readPendingCreates();
  if (!list.includes(room)) return;
  try { localStorage.setItem(PENDING_CREATES_KEY, JSON.stringify(list.filter(k => k !== room))); } catch { /* 同上 */ }
}

// 端末にある下書きのチャット（複合キー）の一覧
export async function draftRooms(): Promise<string[]> {
  try { return await store.keys(); } catch { return []; }
}

export function removeDraft(room: string): Promise<void> {
  return inRoomOrder(room, async () => {
    try { await store.removeItem(room); } catch { /* 消せなくても、次に保存するときに上書きされる */ }
    noteDraftContent(room, false);
  });
}

// 転送で入れ替えた書きかけ（draftStash.ts）。一覧（件名・本文の冒頭など。中身は持たない）はメモリにも持ち、変わったら知らせる
let stashViews: Readonly<Record<string, StashView>> = {};
const stashListeners = new Set<() => void>();
function noteStash(room: string, s: StashState): void {
  const next = { ...stashViews };
  if (s.entries.length) next[room] = { items: s.entries.map(stashItemOf), forwarding: s.forwarding };
  else if (next[room]) delete next[room];
  else return;
  stashViews = next;
  for (const fn of stashListeners) fn();
}
function resetStashViews(keep: (room: string) => boolean): void {
  const next = Object.fromEntries(Object.entries(stashViews).filter(([k]) => keep(k)));
  if (Object.keys(next).length === Object.keys(stashViews).length) return;
  stashViews = next;
  for (const fn of stashListeners) fn();
}
export function stashSnapshot(): Readonly<Record<string, StashView>> {
  return stashViews;
}
export function subscribeStash(fn: () => void): () => void {
  stashListeners.add(fn);
  return () => { stashListeners.delete(fn); };
}
const stashKey = (room: string) => `stash:${room}`;
async function readStashOf(room: string): Promise<StashState> {
  try { return readStash(await stashStore.getItem<unknown>(room), normalizeDraft); } catch { return EMPTY_STASH; }
}
export function loadStash(room: string): Promise<StashState> {
  return inRoomOrder(stashKey(room), () => readStashOf(room));
}
// 読んでから書き換える（同じチャットへの書き換えは1つずつ）。fn が null を返したら書かない。書けなかったら null
export function updateStash(room: string, fn: (s: StashState) => StashState | null): Promise<StashState | null> {
  return inRoomOrder(stashKey(room), async () => {
    const next = fn(await readStashOf(room));
    if (!next) return null;
    try {
      if (next.entries.length) await stashStore.setItem(room, next);
      else await stashStore.removeItem(room);
    } catch {
      return null;
    }
    noteStash(room, next);
    return next;
  });
}
// 起動時に一覧を作る
export async function scanStash(): Promise<void> {
  let keys: string[];
  try { keys = (await stashStore.keys()).slice(0, DRAFT_CONTENT_SCAN_LIMIT); } catch { return; }
  for (const room of keys) noteStash(room, await loadStash(room));
}

export async function removeAccountDrafts(account: string): Promise<void> {
  const target = account.trim().toLowerCase();
  const ofAccount = (k: string) => {
    try { return decodeRoomKey(k).accountEmail.toLowerCase() === target; } catch { return false; }
  };
  resetDraftContent(k => !ofAccount(k));
  try {
    const keys = await store.keys();
    await Promise.all(keys.filter(ofAccount).map(k => store.removeItem(k)));
  } catch { /* 消せなかった分は次のログアウトでまとめて消える */ }
  resetStashViews(k => !ofAccount(k));
  try {
    const keys = await stashStore.keys();
    await Promise.all(keys.filter(ofAccount).map(k => stashStore.removeItem(k)));
  } catch { /* 同上 */ }
}

export async function clearDrafts(): Promise<void> {
  resetDraftContent(() => false);
  resetStashViews(() => false);
  try { await store.clear(); } catch { /* 同上 */ }
  try { await stashStore.clear(); } catch { /* 同上 */ }
}
