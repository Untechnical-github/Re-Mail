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

// 設定の∨（2026-12-21 21:55 本人指示）：保存の形はそのまま（既読は autoReadOnOpenChat / autoReadOnOpenMail、未読の見せ方は unreadBold / unreadAccent）で、
// 2つの真偽値の組み合わせを1つの選択肢として選ぶ
export type ReadOnOpen = "off" | "chat" | "mail" | "both";
export const READ_ON_OPEN_CHOICES: readonly { value: ReadOnOpen; label: string }[] = [
  { value: "off", label: "既読にしない" },
  { value: "chat", label: "チャットを開いたら" },
  { value: "mail", label: "メールを開いたら" },
  { value: "both", label: "チャットかメールを開いたら" },
];
export function readOnOpenOf(s: ReadSyncSettings | undefined): ReadOnOpen {
  const chat = !!s?.autoReadOnOpenChat, mail = !!s?.autoReadOnOpenMail;
  return chat && mail ? "both" : chat ? "chat" : mail ? "mail" : "off";
}
export function readOnOpenSettings(v: ReadOnOpen): Required<ReadSyncSettings> {
  return { autoReadOnOpenChat: v === "chat" || v === "both", autoReadOnOpenMail: v === "mail" || v === "both" };
}

export type UnreadStyle = "bold" | "accent" | "both" | "none";
export const UNREAD_STYLE_CHOICES: readonly { value: UnreadStyle; label: string }[] = [
  { value: "bold", label: "太字で表示する" },
  { value: "accent", label: "アクセントカラーで囲む" },
  { value: "both", label: "太字とアクセントカラー" },
  { value: "none", label: "強調しない" },
];
// 設定画面に出す値。同期していなければ一覧にも出さないので「強調しない」
export function unreadStyleOf(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "unreadBold" | "unreadAccent">): UnreadStyle {
  const bold = showsUnreadBold(s, prefs), accent = showsUnreadAccent(s, prefs);
  return bold && accent ? "both" : bold ? "bold" : accent ? "accent" : "none";
}
export function unreadStylePrefs(v: UnreadStyle): Required<Pick<UiPrefs, "unreadBold" | "unreadAccent">> {
  return { unreadBold: v === "bold" || v === "both", unreadAccent: v === "accent" || v === "both" };
}
