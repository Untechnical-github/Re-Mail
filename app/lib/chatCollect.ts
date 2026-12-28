// チャット単位の操作（アーカイブ・解除・削除・移動・既読／未読・スター・重要・ラベル。README §13.10）の対象を、
// 読み込み済みのメールだけでなく、Gmail の検索でたどったそのチャットのメール全体（表示範囲の場所のもの）から集める。
// - 表示範囲：受信箱・送信済みは常に。アーカイブ・迷惑メール・ゴミ箱は、表示設定が「表示」か、操作を始めた画面がその場所のタブ・
//   その場所を指定した検索のときだけ（extra）。ただしアーカイブの解除だけは、アーカイブを常に範囲に入れる（withArchive）。ボタンで読み込んだメール（revealed）は読み込み済みのものとして足す
// - 候補は Gmail の検索（ID だけ。500件ずつ最後まで）。読み込み済みのメールは、どのチャットのものか決まっているので確かめ直さない。
//   読み込んでいない候補は詳細（本文なし）を取り、チャットへの分け方（groupEmailsByOwnAddress）と同じ判定でそのチャットのものだけを残す
// - 送信直後の仮 ID（fake-）・下書きは入れない。複数のチャット・アカウントにまたがっても、アカウント×ID で1通に数える
// Gmail への通信は呼ぶ側（useChatCollect.ts）が渡す（ここは決まりだけ。テストで境界を確かめられるように）
import type { Email } from "../types/email";
import type { ChatConfig } from "../types/mail";
import { getFindBarBoxKey, type FindBarBoxKey } from "./filterMatch";
import type { ResolvedBoxes } from "./visibleBoxes";
import { type LocalKey, type RoomKeyStr, encodeRoomKey, keysOf } from "./roomKey";
import { groupEmailsByOwnAddress } from "./groupEmails";
import type { OwnAddressBook } from "./ownAddresses";
import { mailIdentity } from "./historySync";

// Gmail の一覧（ID だけ）を1回に取る数（messages.list の上限）
export const COLLECT_LIST_PAGE = 500;
// 詳細を取るときの1回の数（GET /api/emails?ids= の上限）と、同時に流す数
export const COLLECT_DETAIL_CHUNK = 50;
export const COLLECT_DETAIL_PARALLEL = 3;
// Gmail へ当てるときの1回の数（batchModify の上限）
export const APPLY_CHUNK = 1000;
// 個人チャットの1つの検索式に入れるアドレスの数（検索式が長くなりすぎないため。読み込み済みのメールの差出人〔Reply-To で相手が決まったメールの差出人など〕が
// これより多いときは、検索式を分けてすべて候補に含める。アドレスを捨てない）
export const ADDRESSES_PER_QUERY = 20;
// 1つの検索式でたどるページの上限（壊れた次のページの印で止まらないための安全弁）。超えたら部分結果を成功にせず、収集の失敗にする
export const MAX_LIST_PAGES = 2000;

const OPTIONAL_BOXES = ["archive", "spam", "trash"] as const;

// 表示範囲の場所（アカウントの表示設定 resolved と、操作を始めた画面の場所 extra）
export type CollectScope = { boxes: ReadonlySet<FindBarBoxKey>; hidden: Partial<Record<FindBarBoxKey, boolean>> };
export function collectScopeOf(resolved: ResolvedBoxes, extra: readonly string[]): CollectScope {
  const boxes = new Set<FindBarBoxKey>(["inbox", "sent"]);
  for (const b of OPTIONAL_BOXES) if (resolved[b] || extra.includes(b)) boxes.add(b);
  const hidden: Partial<Record<FindBarBoxKey, boolean>> = {};
  for (const b of OPTIONAL_BOXES) if (resolved.hidden?.[b] && !boxes.has(b)) hidden[b] = true;
  return { boxes, hidden };
}

// 画面の場所のタブ・検索の場所の指定から、表示範囲に足す場所（アーカイブ・迷惑メール・ゴミ箱だけ）
export function extraBoxesOf(list: readonly string[]): FindBarBoxKey[] {
  return OPTIONAL_BOXES.filter(b => list.includes(b));
}

// アーカイブの解除は、アーカイブの表示設定・タブ・検索の場所の指定によらず、そのチャットのアーカイブ済みメール全体が対象（2026-12-29 本人指示）。
// 表示範囲にアーカイブを足す（ほかの操作の表示範囲は広げない）
export function withArchive(extra: readonly FindBarBoxKey[]): FindBarBoxKey[] {
  return extra.includes("archive") ? [...extra] : [...extra, "archive"];
}

// 表示範囲のメールか。読み込み済みのメールは、ボタンで読み込んだもの（revealed）も入れる（非表示の場所のものは除く）
export function inCollectScope(e: Pick<Email, "id" | "labelIds" | "isMe">, scope: CollectScope, revealed: ReadonlySet<string>): boolean {
  if (e.id.startsWith("fake-") || e.labelIds?.includes("DRAFT")) return false;
  const box = getFindBarBoxKey(e);
  if (scope.boxes.has(box)) return true;
  return revealed.has(e.id) && !scope.hidden[box];
}

// 表示範囲の場所を、Gmail の検索語と includeSpamTrash にする（場所は詳細のラベルで確かめ直すので、ここは漏れのない広さにする）
export function scopeSearch(scope: CollectScope): { term: string; includeSpamTrash: boolean } {
  const spam = scope.boxes.has("spam"), trash = scope.boxes.has("trash");
  const includeSpamTrash = spam || trash;
  if (scope.boxes.has("archive")) {
    // 受信箱・送信済み・アーカイブ＝迷惑メール・ゴミ箱以外のすべて
    const ex = includeSpamTrash ? [spam ? "" : "-in:spam", trash ? "" : "-in:trash"].filter(Boolean) : [];
    return { term: ex.join(" "), includeSpamTrash };
  }
  const ors = ["in:inbox", "in:sent", ...(spam ? ["in:spam"] : []), ...(trash ? ["in:trash"] : [])];
  return { term: `{${ors.join(" ")}}`, includeSpamTrash };
}

// どのメールがそのチャットの候補か（個人＝相手と、読み込み済みのメールの差出人のアドレス。グループ＝メンバー全員）
export type CollectSpec = { kind: "personal"; addresses: string[] } | { kind: "group"; members: string[] };

// Gmail の検索式に入れてよいアドレス（空白・引用符・括弧・波括弧を含まない、@ のあるもの）
const SAFE_ADDRESS = /^[^\s"(){}]{1,320}@[^\s"(){}]{1,255}$/;
const safe = (a: string): string | null => {
  const v = (a || "").trim().toLowerCase();
  return SAFE_ADDRESS.test(v) ? v : null;
};
const anyRole = (a: string) => `{from:${a} to:${a} cc:${a} bcc:${a}}`;

// 候補を集める Gmail の検索式（個人は ADDRESSES_PER_QUERY 件ずつに分けて複数。重複は除く）。
// 相手（グループはメンバーのどれか）が使えないアドレスなら null（検索しない。読み込み済みのものだけにする）
export function collectQueries(spec: CollectSpec, scope: CollectScope): { q: string; includeSpamTrash: boolean }[] | null {
  const { term, includeSpamTrash } = scopeSearch(scope);
  const withTerm = (who: string) => ({ q: term ? `${who} ${term}` : who, includeSpamTrash });
  if (spec.kind === "personal") {
    const [first, ...rest] = spec.addresses;
    const partner = safe(first || "");
    if (!partner) return null;
    const addrs = [...new Set([partner, ...rest.map(safe).filter((a): a is string => !!a)])];
    const out: { q: string; includeSpamTrash: boolean }[] = [];
    for (let i = 0; i < addrs.length; i += ADDRESSES_PER_QUERY) {
      out.push(withTerm(`{${addrs.slice(i, i + ADDRESSES_PER_QUERY).map(a => `from:${a} to:${a} cc:${a} bcc:${a}`).join(" ")}}`));
    }
    return out;
  }
  const members = spec.members.map(safe);
  if (members.length === 0 || members.some(m => !m)) return null;
  return [withTerm([...new Set(members as string[])].map(anyRole).join(" "))];
}

// 読み込んでいない候補が、どのチャットのものか（チャットへの分け方と同じ判定。読み込み済みのそのアカウントのメールに足して分け直す）。
// 送ったメール・グループのメールは複数のチャットに入ることがあるので、ID → チャットの一覧。
// 足したメールでチャットの名前（ローカルキー）が変わったとき（表示名の違うメールが新しい）は、対象のチャットの読み込み済みのメールを
// いちばん多く含むチャットをそのチャットとみなす（名前が変わっただけで取りこぼさない）
export function candidateRooms(
  candidates: readonly Email[],
  accountEmails: readonly Email[],
  account: string,
  book: OwnAddressBook,
  configs: Record<LocalKey, ChatConfig>,
  targets: readonly { room: RoomKeyStr; loaded: readonly Pick<Email, "id">[] }[] = [],
): Map<string, RoomKeyStr[]> {
  const ids = new Set(candidates.map(c => c.id));
  const all = [...accountEmails.filter(e => !ids.has(e.id)), ...candidates.map(c => ({ ...c, accountId: account }))];
  const groups = groupEmailsByOwnAddress(all, account, book, configs);
  const roomOfLocal = new Map<LocalKey, RoomKeyStr[]>();
  keysOf(groups).forEach(local => roomOfLocal.set(local, [encodeRoomKey(account, local)]));
  const present = new Set([...roomOfLocal.values()].flat());
  for (const t of targets) {
    if (present.has(t.room) || t.loaded.length === 0) continue;
    const want = new Set(t.loaded.map(e => e.id));
    let best: LocalKey | null = null, bestN = 0;
    for (const local of keysOf(groups)) {
      const n = groups[local].filter(e => want.has(e.id)).length;
      if (n > bestN) { best = local; bestN = n; }
    }
    if (best) roomOfLocal.get(best)?.push(t.room);
  }
  const out = new Map<string, RoomKeyStr[]>();
  keysOf(groups).forEach(local => {
    const rooms = roomOfLocal.get(local) || [];
    for (const e of groups[local]) {
      if (!ids.has(e.id)) continue;
      const list = out.get(e.id);
      if (list) list.push(...rooms); else out.set(e.id, [...rooms]);
    }
  });
  return out;
}

// アカウント×ID で重なりを除く（先に出たものを残す）
export function dedupeMail<T extends Pick<Email, "id" | "accountId">>(list: readonly T[], fallbackAccount: string): T[] {
  const seen = new Set<string>();
  return list.filter(e => { const k = mailIdentity(e, fallbackAccount); if (seen.has(k)) return false; seen.add(k); return true; });
}

// 1つのチャットの集める対象
export type CollectRoom = { room: RoomKeyStr; account: string; spec: CollectSpec | null; loaded: readonly Email[] };
export type CollectDeps = {
  // ID だけの一覧の1ページ（読めなければ null）
  list: (account: string, q: string, includeSpamTrash: boolean, pageToken: string) => Promise<{ ids: string[]; nextPageToken: string | null } | null>;
  // 詳細（本文なし）。1件でも取れなければ null（消えたメールは返さないだけ）
  details: (account: string, ids: string[]) => Promise<Email[] | null>;
  accountEmails: (account: string) => readonly Email[];
  book: (account: string) => OwnAddressBook;
  configs: (account: string) => Record<LocalKey, ChatConfig>;
  scope: (account: string) => CollectScope;
  revealed: ReadonlySet<string>;
  fallbackAccount: string;
};
// byRoom＝チャットごとの対象（アカウントの付いたメール）、emails＝全部（アカウント×ID で1通）
export type CollectResult = { ok: true; byRoom: Map<RoomKeyStr, Email[]>; emails: Email[] } | { ok: false };

// 検索式でたどった ID をすべて（500件ずつ最後まで）。読めない・ページ数の安全弁（MAX_LIST_PAGES）を超えたときは null（部分結果を返さない）
export async function listAllIds(deps: Pick<CollectDeps, "list">, account: string, q: string, includeSpamTrash: boolean): Promise<string[] | null> {
  const ids: string[] = [];
  let pageToken = "";
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const r = await deps.list(account, q, includeSpamTrash, pageToken);
    if (!r) return null;
    ids.push(...r.ids);
    if (!r.nextPageToken) return ids;
    pageToken = r.nextPageToken;
  }
  // ページ数の安全弁を超えた：部分結果を成功として返さない（収集の失敗にする）
  return null;
}

// 詳細を50件ずつ（同時に3つまで）。1つでも取れなければ null
async function fetchDetails(deps: Pick<CollectDeps, "details">, account: string, ids: string[]): Promise<Email[] | null> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += COLLECT_DETAIL_CHUNK) chunks.push(ids.slice(i, i + COLLECT_DETAIL_CHUNK));
  const out: Email[] = [];
  let failed = false;
  let next = 0;
  const worker = async () => {
    while (!failed && next < chunks.length) {
      const chunk = chunks[next++];
      const got = await deps.details(account, chunk);
      if (!got) { failed = true; return; }
      out.push(...got);
    }
  };
  await Promise.all(Array.from({ length: Math.min(COLLECT_DETAIL_PARALLEL, chunks.length) }, worker));
  return failed ? null : out;
}

export async function collectChatMail(rooms: readonly CollectRoom[], deps: CollectDeps): Promise<CollectResult> {
  const byRoom = new Map<RoomKeyStr, Email[]>();
  const accounts = [...new Set(rooms.map(r => r.account))];
  for (const account of accounts) {
    const scope = deps.scope(account);
    const mine = rooms.filter(r => r.account === account);
    const loadedIds = new Set(deps.accountEmails(account).filter(e => !e.id.startsWith("fake-")).map(e => e.id));
    // 読み込み済み：そのチャットに入っている表示範囲のメール
    for (const r of mine) byRoom.set(r.room, dedupeMail(r.loaded.filter(e => inCollectScope(e, scope, deps.revealed)).map(e => ({ ...e, accountId: account })), account));
    // 読み込んでいない候補（同じ検索式は1回だけ）
    const unknown = new Set<string>();
    const done = new Map<string, string[]>();
    for (const r of mine) {
      if (!r.spec) continue;
      for (const query of collectQueries(r.spec, scope) || []) {
        const key = `${query.includeSpamTrash ? 1 : 0}|${query.q}`;
        let ids = done.get(key);
        if (!ids) {
          const listed = await listAllIds(deps, account, query.q, query.includeSpamTrash);
          if (!listed) return { ok: false };
          ids = listed;
          done.set(key, ids);
        }
        ids.forEach(id => { if (!loadedIds.has(id) && !id.startsWith("fake-")) unknown.add(id); });
      }
    }
    if (unknown.size === 0) continue;
    const details = await fetchDetails(deps, account, [...unknown]);
    if (!details) return { ok: false };
    const usable = details.filter(e => !e.labelIds?.includes("DRAFT")).map(e => ({ ...e, accountId: account }));
    const roomsOf = candidateRooms(usable, deps.accountEmails(account), account, deps.book(account), deps.configs(account), mine);
    const seen = new Map(mine.map(r => [r.room, new Set((byRoom.get(r.room) || []).map(m => m.id))] as const));
    const none = new Set<string>();
    for (const e of usable) {
      if (!inCollectScope(e, scope, none)) continue;
      for (const room of roomsOf.get(e.id) || []) {
        const ids = seen.get(room);
        if (!ids || ids.has(e.id)) continue;
        ids.add(e.id);
        byRoom.get(room)?.push(e);
      }
    }
  }
  const emails = dedupeMail([...byRoom.values()].flat(), deps.fallbackAccount);
  return { ok: true, byRoom, emails };
}

// 集めたメールのうち、読み込んでいないもの（画面は変えず、Gmail にだけ送る分）
export function unloadedOf(collected: readonly Email[], loaded: readonly Pick<Email, "id" | "accountId">[], fallbackAccount: string): Email[] {
  const known = new Set(loaded.map(e => mailIdentity(e, fallbackAccount)));
  return collected.filter(e => !known.has(mailIdentity(e, fallbackAccount)));
}
