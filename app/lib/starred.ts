// Gmail のスター（STARRED ラベル）まわりの純粋な処理（README §13.10・§14.3）。
// メッセージのピン留めは廃止し、スターに一本化した（2026-12-13）。チャットのピン留めは今までどおり。
import type { Email } from "../types/email";
import { STARRED_LABEL } from "./mailboxOps";
import { IMPORTANT_LABEL_ID } from "./gmailLabels";
import type { FilterAction } from "./filterMatch";

export function isStarred(e: Pick<Email, "labelIds">): boolean {
  return !!e.labelIds?.includes(STARRED_LABEL);
}

// スターを付けた／外した形のメール（画面の一覧に先に当てる。Gmail が失敗したら applyStarLabels の逆で戻す）
export function applyStarLabels<E extends Pick<Email, "labelIds">>(e: E, starred: boolean): E {
  const without = (e.labelIds || []).filter(l => l !== STARRED_LABEL);
  return { ...e, labelIds: starred ? [...without, STARRED_LABEL] : without };
}

// 「スター付き」タブに出すメールか。スターが付いていて、ゴミ箱・迷惑メールでないもの
// （Gmail のスター付きの一覧と同じ。ゴミ箱・迷惑メールに移ったメールのスターは外さないが、一覧には出さない）
export function isListedStarred(e: Pick<Email, "labelIds" | "id">): boolean {
  return isStarred(e) && !e.id.startsWith("fake-") && !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM");
}

// 「重要」タブに出すメールか。重要マーク（IMPORTANT）が付いていて、ゴミ箱・迷惑メールでないもの（Gmail の重要の一覧と同じ）
export function isListedImportant(e: Pick<Email, "labelIds" | "id">): boolean {
  return !!e.labelIds?.includes(IMPORTANT_LABEL_ID) && !e.id.startsWith("fake-") && !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM");
}

// 「未読」タブに出すメールか。未読（UNREAD）で、ゴミ箱・迷惑メールでないもの。
// チャットを開いて既読になったら、画面が更新された時点でタブから消える（保持しない。2026-12-17 本人指示）
export function isListedUnread(e: Pick<Email, "labelIds" | "id">): boolean {
  return !!e.labelIds?.includes("UNREAD") && !e.id.startsWith("fake-") && !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM");
}

// 「添付」タブに出すメールか。添付ファイルがあり、ゴミ箱・迷惑メールでないもの。
// 一覧の軽い取得では添付の有無が分からないので、添付タブの追加取得（has:attachment）で取ったメールには
// hasAttachment の印を付けて判定する（本文を取ったメールは attachments の一覧でも分かる）
export function isListedAttachment(e: Pick<Email, "labelIds" | "id" | "attachments" | "hasAttachment">): boolean {
  const has = e.hasAttachment ?? !!(e.attachments && e.attachments.length > 0);
  return has && !e.id.startsWith("fake-") && !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM");
}

// 印の付いたメール（listed）を含むチャット。archived はアーカイブしたチャット（通常の一覧と同じく出さない）。
// 並びは、チャットのピン留め（pinned）が先、そのあとは印の付いたメール（そのタブの対象メール）のうち最新のものの日時の新しい順
// （印の付いていない最新のメールは並びに使わない）
export function markedRooms<K extends string>(
  grouped: Readonly<Record<K, readonly Email[]>>,
  listed: (e: Email) => boolean,
  opts: { archived: (room: K) => boolean; pinned: (room: K) => boolean },
): K[] {
  const latest = (room: K) => Math.max(0, ...((grouped[room] || []) as readonly Email[]).filter(listed).map(e => new Date(e.date).getTime() || 0));
  return (Object.keys(grouped) as K[])
    .filter(room => !opts.archived(room) && (grouped[room] || []).some(listed))
    .sort((a, b) => Number(opts.pinned(b)) - Number(opts.pinned(a)) || latest(b) - latest(a));
}
// スター付きメールを含むチャット（スター付きタブ）
export function starredRooms<K extends string>(grouped: Readonly<Record<K, readonly Email[]>>, opts: { archived: (room: K) => boolean; pinned: (room: K) => boolean }): K[] {
  return markedRooms(grouped, isListedStarred, opts);
}
// 重要マークの付いたメールを含むチャット（重要タブ。スター付きタブと同じ作り）
export function importantRooms<K extends string>(grouped: Readonly<Record<K, readonly Email[]>>, opts: { archived: (room: K) => boolean; pinned: (room: K) => boolean }): K[] {
  return markedRooms(grouped, isListedImportant, opts);
}

// 未読メールを含むチャット（未読タブ。スター付きタブと同じ作り）
export function unreadRooms<K extends string>(grouped: Readonly<Record<K, readonly Email[]>>, opts: { archived: (room: K) => boolean; pinned: (room: K) => boolean }): K[] {
  return markedRooms(grouped, isListedUnread, opts);
}
// 添付ファイルのあるメールを含むチャット（添付タブ。スター付きタブと同じ作り）
export function attachmentRooms<K extends string>(grouped: Readonly<Record<K, readonly Email[]>>, opts: { archived: (room: K) => boolean; pinned: (room: K) => boolean }): K[] {
  return markedRooms(grouped, isListedAttachment, opts);
}

// 以前のメッセージのピン留めの行（D1 の chat_configs で、roomId を持つ行）を、スターへ移す対象にまとめる。
// 読み込み時に D1 から来た行のうち、ピン留めが付いているもの（is_pinned が 1）だけ。付いていない行は何もしない（消すだけの行）
export type LegacyMessagePin = { account: string; messageId: string };
export function legacyPinsToStar(rows: { chat_id: string; account_email: string | null; is_pinned: number | boolean | null }[], defaultAccount: string): LegacyMessagePin[] {
  const out: LegacyMessagePin[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (!(r.is_pinned === 1 || r.is_pinned === true)) continue;
    const account = r.account_email || defaultAccount;
    const key = `${account.toLowerCase()}|${r.chat_id}`;
    if (!r.chat_id || seen.has(key)) continue;
    seen.add(key);
    out.push({ account, messageId: r.chat_id });
  }
  return out;
}

// 継続フィルターの実行の読み替え：以前の「ピン留め」（pin）は「スターを付ける」（star）として動かす（保存値は書き換えず、読み込み時に読み替える。
// 次にそのフィルターを保存したときに star で保存される）。知らない値はそのまま返す（hide などの廃止した値は呼び出し側で扱う）
export function normalizeFilterAction<T>(action: T | "pin"): T | FilterAction {
  return action === "pin" ? "star" : action;
}
