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

// 設定の∨（2026-12-21 21:55 本人指示）。未読の見せ方の∨の中はそれぞれのチェックボックス（22:10 の本人指示。「両方」「なし」の選択肢は作らない）。
// 既読は 2026-12-22 本人指示で「既読にするタイミング」のラジオボタン（既読にしない／チャットを開く／メールを開く）にした。
// 保存の形はそのまま（既読は autoReadOnOpenChat / autoReadOnOpenMail、未読の見せ方は unreadBold / unreadAccent）
export type ReadTiming = "never" | "chat" | "mail";
export const READ_TIMING_CHOICES: readonly { value: ReadTiming; label: string }[] = [
  { value: "never", label: "既読にしない" },
  { value: "chat", label: "チャットを開く" },
  { value: "mail", label: "メールを開く" },
];
// チャットを開いたら既読にしていれば「チャットを開く」（メールを開いたときだけのほうが遅い）
export function readTimingOf(s: ReadSyncSettings | undefined): ReadTiming {
  return s?.autoReadOnOpenChat ? "chat" : s?.autoReadOnOpenMail ? "mail" : "never";
}
// 選んだタイミングの保存値。「チャットを開く」はメールを開いたときも既読にする（検索結果からメールだけを開いたときも既読になるように）
export function readTimingSettings(v: ReadTiming): Required<ReadSyncSettings> {
  return v === "chat" ? { autoReadOnOpenChat: true, autoReadOnOpenMail: true }
    : v === "mail" ? { autoReadOnOpenChat: false, autoReadOnOpenMail: true }
    : { autoReadOnOpenChat: false, autoReadOnOpenMail: false };
}

export type UnreadStyle = "bold" | "accent";
export const UNREAD_STYLE_CHOICES: readonly { value: UnreadStyle; label: string }[] = [
  { value: "bold", label: "太字で表示する" },
  { value: "accent", label: "アクセントカラーで囲む" },
];
// 設定画面に出す選択。同期していなければ一覧にも出さないので、どちらも選んでいない表示
export function unreadStylePicked(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "unreadBold" | "unreadAccent">): UnreadStyle[] {
  return UNREAD_STYLE_CHOICES.map(c => c.value).filter(v => v === "bold" ? showsUnreadBold(s, prefs) : showsUnreadAccent(s, prefs));
}
// メッセージ画面の未読メール（別の設定 talkUnreadBold / talkUnreadAccent。既定は太字のみ）。
// 2026-12-22 17:53 の本人指示で、チャット一覧と同じく同期していなければどちらも出さない（設定もグレーアウト）
export function showsTalkUnreadBold(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "talkUnreadBold">): boolean {
  return isReadSyncOn(s) && prefs.talkUnreadBold !== false;
}
export function showsTalkUnreadAccent(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "talkUnreadAccent">): boolean {
  return isReadSyncOn(s) && !!prefs.talkUnreadAccent;
}
export function talkUnreadStylePicked(s: ReadSyncSettings | undefined, prefs: Pick<UiPrefs, "talkUnreadBold" | "talkUnreadAccent">): UnreadStyle[] {
  return UNREAD_STYLE_CHOICES.map(c => c.value).filter(v => v === "bold" ? showsTalkUnreadBold(s, prefs) : showsTalkUnreadAccent(s, prefs));
}
export function talkUnreadStyleToggle(prefs: Pick<UiPrefs, "talkUnreadBold" | "talkUnreadAccent">, v: UnreadStyle): Pick<UiPrefs, "talkUnreadBold" | "talkUnreadAccent"> {
  return v === "bold" ? { talkUnreadBold: prefs.talkUnreadBold === false } : { talkUnreadAccent: !prefs.talkUnreadAccent };
}
export function unreadStyleToggle(prefs: Pick<UiPrefs, "unreadBold" | "unreadAccent">, v: UnreadStyle): Pick<UiPrefs, "unreadBold" | "unreadAccent"> {
  return v === "bold" ? { unreadBold: prefs.unreadBold === false } : { unreadAccent: !prefs.unreadAccent };
}
