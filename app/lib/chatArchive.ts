// チャットのアーカイブ（README §13.10）。Re:Mail 独自の非表示の代わりに、Gmail のアーカイブに同期させる。
// - アーカイブ：場所の選択の画面で選んだ場所のメール（表示範囲のそのチャットのメール全体。lib/chatCollect.ts）を Gmail でアーカイブし、これから届くメールは Gmail のフィルター
//   （その相手〔グループなら参加者のいずれか〕からのメールをアーカイブする。gmailFilters.ts の chatArchiveFilter）でアーカイブさせる
//   （以前の Re:Mail の継続ルール〔filterArchiveRoom〕は 2026-12-13 に廃止し、Gmail のフィルターへ移す）
// - 解除：そのフィルターを消し、そのチャットのアーカイブ済みのメール（表示範囲のもの）を受信箱に戻す
// このファイルは純粋関数だけ（継続ルール・フィルターの読み取りと結果の伝え方）
import type { ChatConfig } from "../types/mail";
import type { LabelChange } from "./mailboxOps";
import { STARRED_LABEL_ID, IMPORTANT_LABEL_ID } from "./gmailLabels";
import { type LocalKey, type RoomKeyStr, decodeRoomKey, encodeRoomKey, keysOf } from "./roomKey";

// どのメールがそのチャットのものか（フィルターの条件に使う。今あるメールを集めるのは lib/chatCollect.ts）
export type ChatArchiveSpec =
  | { kind: "personal"; partner: string; ownAddress: string }
  | { kind: "group"; members: string[]; ownAddress: string };

// 以前の継続ルール（チャットのアーカイブ。D1 の行）か。2026-12-13 に廃止し、Gmail のフィルターへ移す（useMailApp.ts の移行）。
// 移し終えるまでは、そのチャットをアーカイブしたものとして扱う（一覧に出さない）が、Re:Mail が自動でアーカイブすることはもう無い
export function isChatArchiveRule(cfg: ChatConfig | undefined): boolean {
  return !!cfg && cfg.filterAction === "archive" && !!cfg.filterContinuous && typeof cfg.filterArchiveRoom === "string" && !!cfg.filterArchiveRoom;
}

// アーカイブしているチャットの、その元：Gmail のフィルター（gmail）か、まだ移していない以前の継続ルールの行（legacy）
export type ArchiveRef =
  | { kind: "gmail"; account: string; filterId: string; addresses: string[]; ownAddress: string | null }
  | { kind: "legacy"; ruleKey: RoomKeyStr };

// 以前の継続ルールの行から：アーカイブしているチャット（複合キー）→ その行。ルールは対象のチャットと同じアカウントに置く
export function archivedRoomsOf(configs: Record<RoomKeyStr, ChatConfig>): Map<RoomKeyStr, ArchiveRef> {
  const out = new Map<RoomKeyStr, ArchiveRef>();
  keysOf(configs).forEach(ruleKey => {
    const cfg = configs[ruleKey];
    if (!isChatArchiveRule(cfg)) return;
    try {
      const { accountEmail } = decodeRoomKey(ruleKey);
      out.set(encodeRoomKey(accountEmail, cfg.filterArchiveRoom as LocalKey), { kind: "legacy", ruleKey });
    } catch { /* 複合キーでない古いデータは無視する */ }
  });
  return out;
}

// Gmail のチャットのアーカイブのフィルター（gmailFilters.ts の chatArchiveOf）から：そのフィルターで届いたメールがアーカイブされるチャット。
// 個人＝相手のアドレスがフィルターの1つのアドレスと同じ、グループ＝参加者のアドレスの組がフィルターのアドレスの組と同じ。
// フィルターに自分のアドレス（deliveredto）があれば、そのアドレスのチャットだけ（無ければ、そのアカウントのどの自分のアドレスのチャットも）
export type ArchiveFilterInfo = { account: string; filterId: string; addresses: string[]; ownAddress: string | null };
export function archivedRoomsFromFilters(
  rooms: readonly RoomKeyStr[],
  filters: readonly ArchiveFilterInfo[],
  addressesOf: (room: RoomKeyStr) => string[],
): Map<RoomKeyStr, ArchiveRef> {
  const out = new Map<RoomKeyStr, ArchiveRef>();
  if (filters.length === 0) return out;
  const keyOf = (list: string[]) => [...new Set(list.map(a => a.trim().toLowerCase()).filter(Boolean))].sort().join(",");
  const byKey = new Map<string, ArchiveFilterInfo[]>();
  for (const f of filters) {
    const k = `${f.account.toLowerCase()}|${keyOf(f.addresses)}`;
    byKey.set(k, [...(byKey.get(k) || []), f]);
  }
  for (const room of rooms) {
    let d: ReturnType<typeof decodeRoomKey>;
    try { d = decodeRoomKey(room); } catch { continue; }
    const addrs = addressesOf(room);
    if (addrs.length === 0) continue;
    const list = byKey.get(`${d.accountEmail.toLowerCase()}|${keyOf(addrs)}`);
    const own = (d.ownAddress || d.accountEmail).toLowerCase();
    const hit = list?.find(f => !f.ownAddress || f.ownAddress === own);
    if (hit) out.set(room, { kind: "gmail", ...hit });
  }
  return out;
}

// チャットのアーカイブ・解除の結果（1回の操作の全チャット分をまとめる）。
// moved＝Gmail で動かせた数、failed＝動かせなかった（Gmail が受け付けなかった・途中の例外で動かせなかった。再試行の対象の）メールの数
// （件数の上限・打ち切りは 2026-12-29 本人指示で廃止。読み込んでいないメールは場所の選択の画面で集め終えてから動かすので、探せなかったときの印も無い）
export type ChatMoveResult = { moved: number; failed: number };
export const EMPTY_CHAT_MOVE_RESULT: Readonly<ChatMoveResult> = Object.freeze({ moved: 0, failed: 0 });
export function addChatMoveResult(a: ChatMoveResult, b: ChatMoveResult): ChatMoveResult {
  return { moved: a.moved + b.moved, failed: a.failed + b.failed };
}

// 結果をどう伝えるか。失敗が無く全部動かせたときは何も出さず（画面で分かる。2026-12-28 本人指示）、失敗があるときは、できなかったことだけを1つのトーストで伝える
// （以前は画面に読み込み済みのメールの移動を別に送っていて、成功と失敗のトーストが同時に出ることがあった）。
// 次の行動の案内・括弧書きは出さない（2026-12-27 本人指示）
export function chatMoveResultToast(mode: "archive" | "unarchive", r: ChatMoveResult): { kind: "error"; message: string } | null {
  return r.failed > 0 ? { kind: "error", message: archiveFailMessage(mode, r.failed) } : null;
}

// メールの操作の失敗の文（アーカイブ・解除・移動・削除・既読・未読で共通。n＝できなかった［再試行の対象の］メールの件数。2026-12-30 本人指示）
export function mailFailMessage(what: "アーカイブ" | "アーカイブ解除" | "移動" | "削除" | "既読" | "未読", n: number): string {
  return `${n}件のメールの${what}に失敗しました`;
}

export function archiveFailMessage(mode: "archive" | "unarchive", n: number): string {
  return mailFailMessage(mode === "archive" ? "アーカイブ" : "アーカイブ解除", n);
}

export function moveFailMessage(n: number): string {
  return mailFailMessage("移動", n);
}

// スター・重要・ラベルの付け外しの失敗の文（n＝この回の再試行の対象のメールの件数。undefined は件数が分からないとき［集められなかった分］で、件数なし。2026-12-30 本人指示）
// スターだけ・重要だけ：付けるだけ→「スターをつけられませんでした」、外すだけ→「スターを外せませんでした」、混在→「つけ外しできませんでした」。それ以外（通常ラベル・スターと重要の混在など）は付け外し問わず「ラベル編集に失敗しました」
export function labelFailMessage(change: LabelChange, n?: number): string {
  const ids = [...change.addLabelIds, ...change.removeLabelIds];
  const name = ids.length > 0 && ids.every(id => id === STARRED_LABEL_ID) ? "スター" : ids.length > 0 && ids.every(id => id === IMPORTANT_LABEL_ID) ? "重要" : "ラベル";
  const mails = n === undefined ? "メール" : `${n}件のメール`;
  if (name === "ラベル") return `${mails}のラベル編集に失敗しました`;
  const add = change.addLabelIds.length > 0;
  const remove = change.removeLabelIds.length > 0;
  if (add && remove) return `${mails}に${name}をつけ外しできませんでした`;
  return remove ? `${mails}から${name}を外せませんでした` : `${mails}に${name}をつけられませんでした`;
}
