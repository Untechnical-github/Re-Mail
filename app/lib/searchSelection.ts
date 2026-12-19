// 検索結果のメールを選んでまとめて操作するときの、アカウントごとの対象（README §14.7）。
// 選んだメールはアカウント＋ID（mailIdentity）で持つ（連携アカウントどうしで同じ ID のメールがあるため）。
// 場所で使えない操作（アーカイブ済みのアーカイブ、ゴミ箱の削除、送信済みの移動。isActionBoxRestricted）と、
// 送信直後の仮 ID・すでにその状態のメールは対象から外す。アカウントごとに Gmail へ送る
import type { Email } from "../types/email";
import { getFindBarBoxKey, isActionBoxRestricted } from "./filterMatch";
import { mailIdentity } from "./historySync";
import { isStarred } from "./starred";
import { isImportant } from "./gmailLabels";

export type SearchBulkAction = "archive" | "star" | "unstar" | "important" | "unimportant" | "delete" | "read" | "unread" | "move" | "labels";
export type MoveTarget = "INBOX" | "ARCHIVE" | "SPAM" | "TRASH";
const MOVE_BOX: Record<MoveTarget, string> = { INBOX: "inbox", ARCHIVE: "archive", SPAM: "spam", TRASH: "trash" };

export function selectedEmails(selected: ReadonlySet<string>, emails: readonly Email[], defaultAccount: string): Email[] {
  const seen = new Set<string>();
  return emails.filter(e => {
    const k = mailIdentity(e, defaultAccount);
    if (!selected.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// 押せるか・どの向きか（スターは選んだものがすべて付いていれば外す。既読は選んだものがすべて既読なら未読にする）
export function allStarred(list: readonly Email[]): boolean {
  return list.length > 0 && list.every(isStarred);
}
// 重要マークもスターと同じく、選んだものがすべて付いていれば外す（2026-12-20 にラベルの画面から独立させた）
export function allImportant(list: readonly Email[]): boolean {
  return list.length > 0 && list.every(isImportant);
}
export function allRead(list: readonly Email[]): boolean {
  return list.length > 0 && list.every(e => !e.labelIds?.includes("UNREAD"));
}

export function bulkTargets(action: SearchBulkAction, list: readonly Email[], defaultAccount: string, moveTo?: MoveTarget): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of list) {
    if (e.id.startsWith("fake-")) continue;
    const box = getFindBarBoxKey(e);
    const unread = !!e.labelIds?.includes("UNREAD");
    const ok = action === "archive" ? !isActionBoxRestricted("archive", box)
      : action === "delete" ? !isActionBoxRestricted("delete", box)
      : action === "move" ? !!moveTo && !isActionBoxRestricted("move", box) && MOVE_BOX[moveTo] !== box
      : action === "star" ? !isStarred(e)
      : action === "unstar" ? isStarred(e)
      : action === "important" ? !isImportant(e)
      : action === "unimportant" ? isImportant(e)
      : action === "read" ? unread
      : action === "unread" ? !unread
      : true;
    if (!ok) continue;
    const account = e.accountId || defaultAccount;
    const ids = out.get(account) || [];
    if (!ids.includes(e.id)) ids.push(e.id);
    out.set(account, ids);
  }
  return out;
}

export function bulkCount(m: Map<string, string[]>): number {
  let n = 0;
  m.forEach(ids => { n += ids.length; });
  return n;
}

// 選択の付け外し（表示中をすべて選ぶ・外す）
export function toggleKey(selected: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(selected);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}
export function toggleAllKeys(selected: ReadonlySet<string>, keys: readonly string[]): Set<string> {
  const all = keys.length > 0 && keys.every(k => selected.has(k));
  const next = new Set(selected);
  keys.forEach(k => (all ? next.delete(k) : next.add(k)));
  return next;
}

// 全選択：表示中の keys をすべて選ぶ（解除はしない。解除はアクションバーのキャンセル。2026-12-18）
export function selectAllKeys(selected: ReadonlySet<string>, keys: readonly string[]): Set<string> {
  const next = new Set(selected);
  keys.forEach(k => next.add(k));
  return next;
}

// 表示中の keys がすべて選ばれているか（keys が空なら false）
export function allKeysSelected(selected: Iterable<string>, keys: readonly string[]): boolean {
  const set = new Set(selected);
  return keys.length > 0 && keys.every(k => set.has(k));
}

// ---- チャットとメールの選び分け（検索結果のアクションバー。README §14.7） ----
// 検索結果ではチャット（アドレス・名前の結果）もメール（件名・本文の結果）も選べる。アクションバーはチャットなら一覧のもの、メールならトークのものを出すので、
// 混ぜて選ぶと操作が定まらない（「移動」「削除」の対象も、「返信」「転送」の相手も）。そこで最初に選んだ種類で固定し、もう一方の種類のチェックは押せなくする。
// 全部外せば固定は解ける
export type SelectionKind = "room" | "mail";

export function selectionKind(roomCount: number, mailCount: number): SelectionKind | null {
  if (roomCount > 0) return "room";
  if (mailCount > 0) return "mail";
  return null;
}

// いまの固定のもとで、その種類のチェックを付け外しできるか（固定が無ければどちらも可。外すのは固定の種類しか選べないので常に可）
export function canToggleKind(locked: SelectionKind | null, kind: SelectionKind): boolean {
  return locked === null || locked === kind;
}

// 返信・転送はメール1件のときだけ（選んだものが複数・チャット・0件なら null）
export function singleMail(kind: SelectionKind | null, mails: readonly Email[]): Email | null {
  return kind === "mail" && mails.length === 1 ? mails[0] : null;
}

// 名前の変更はチャット1件のときだけ
export function singleRoom(kind: SelectionKind | null, rooms: readonly string[]): string | null {
  return kind === "room" && rooms.length === 1 ? rooms[0] : null;
}
