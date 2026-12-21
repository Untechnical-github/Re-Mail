// Gmail と既読を同期しているか（設定の「メッセージ」の「既読」のどちらかがオン）と、未読の見せ方（2026-12-21 本人指示）。
// 同期していないと、開いても既読にならず未読が溜まる一方なので、未読の太字・アクションバーの「既読」・未読の数は出さない
import type { Email } from "../types/email";
import type { UiPrefs } from "./uiPrefs";
import { isListedUnread } from "./starred";

type ReadSyncSettings = { autoReadOnOpenChat?: boolean; autoReadOnOpenMail?: boolean };

export function isReadSyncOn(s: ReadSyncSettings | undefined): boolean {
  return !!s?.autoReadOnOpenChat || !!s?.autoReadOnOpenMail;
}

// チャットの行の未読の数（バッジ）。既定は表示（設定を足す前から出していたため。false で隠す）
export function showsChatUnreadCount(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "chatUnreadCount">): boolean {
  return isReadSyncOn(s) && prefs.chatUnreadCount !== false;
}

// ナビゲーションバーのホームの未読の数（新しいUIだけ。ナビバー自体が新しいUIにしか無い）。既定は出さない
export function showsNavUnreadCount(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "navUnreadCount">): boolean {
  return isReadSyncOn(s) && !!prefs.navUnreadCount;
}

// 未読のチャットの太字（既定で有効。false で太字にしない）・アクセントカラーの枠（既定で無効）。同期していなければどちらも出さない
export function showsUnreadBold(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "unreadBold">): boolean {
  return isReadSyncOn(s) && prefs.unreadBold !== false;
}
export function showsUnreadAccent(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "unreadAccent">): boolean {
  return isReadSyncOn(s) && !!prefs.unreadAccent;
}

// ホームの未読の数：「未読」タブのチャット（アーカイブしたチャットは除く）にある未読メールの数。
// 自分が送ったメール（isOwn）は数えない（チャットの行のバッジと同じ。chatListUi.ts の unreadCountOf）
export function homeUnreadCount<K extends string, E extends Pick<Email, "labelIds" | "id">>(rooms: readonly K[], emailsOf: (room: K) => readonly E[],
  isOwn: (e: E) => boolean): number {
  let n = 0;
  for (const r of rooms) for (const e of emailsOf(r)) if (isListedUnread(e) && !isOwn(e)) n++;
  return n;
}
