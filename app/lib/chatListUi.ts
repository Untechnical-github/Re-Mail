// チャット一覧の見た目と指の操作の純粋な判定（README §14.3。app/components/ChatList.tsx）。
// 行のアバター（頭文字と色）・時刻の出し方・行の操作（ピン・アーカイブ・既読など）の向き・
// 行のスワイプ（右でアーカイブ、左で既読／未読とその他）と一覧のスワイプ（アドレスのタブの切り替え）の分け方・長押し
import type { Email } from "../types/email";

// ---- アバター（Re:Mail 自身の /api/avatar と同じ頭文字と色を、通信せずに描く） ----

// 頭文字（大文字）。空なら「?」。絵文字などサロゲートペアは1文字として扱う
export function avatarInitial(name: string): string {
  const first = Array.from((name || "").trim())[0];
  return first ? first.toUpperCase() : "?";
}

// 名前から決まる色相（0〜359。/api/avatar と同じハッシュ。同じ名前はいつも同じ色）
export function avatarHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return Math.abs(hash) % 360;
}

// ---- 時刻（今日は時刻、昨日は「昨日」、今年は月日、それより前は年月日） ----
export function listTime(date: Date | string | number, now: Date = new Date()): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(d, yesterday)) return "昨日";
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

// ---- 行の操作（選択モードのアクションバーと同じ決まりを、1件のチャットに当てる。ui.tsx の ActionBar） ----

type MailLike = Pick<Email, "labelIds" | "isMe">;

// チャットのメールがすべて対象外のため使えない操作か（削除はゴミ箱・送ったメールだけ、移動は送ったメールだけのとき。メールが無ければ使える）
export function isChatActionRestricted(action: "delete" | "move", emails: readonly MailLike[]): boolean {
  if (emails.length === 0) return false;
  if (action === "delete") return emails.every(e => e.labelIds?.includes("TRASH") || e.labelIds?.includes("SENT") || e.isMe);
  return emails.every(e => e.labelIds?.includes("SENT") || e.isMe);
}

// 一覧の未読の数（バッジと太字）。自分が送ったメール（isOwn。チャットへの分け方と同じ isOwnMail）は数えない。
// グループやエイリアス・自分あてに送ると、Gmail は送ったメールの写しに受信箱と未読を付けるため、自分の送信でバッジが増えていた（2026-12-15 本番）。
// 表示の数え方だけで、Gmail の未読（UNREAD）は変えない
export function unreadCountOf<T extends MailLike>(emails: readonly T[], isOwn: (e: T) => boolean): number {
  let n = 0;
  for (const e of emails) if (e.labelIds?.includes("UNREAD") && !isOwn(e)) n++;
  return n;
}

export type ChatRowAct = "pin" | "unpin" | "archive" | "unarchive" | "read" | "unread" | "delete" | "move";

// 1件のチャットに出す操作の向き。read は既読／未読にするメールが無ければ null（押せない）
export function chatRowActions(s: { emails: readonly MailLike[]; readTargets: readonly MailLike[]; pinned: boolean; archived: boolean }): {
  pin: "pin" | "unpin"; archive: "archive" | "unarchive"; read: "read" | "unread" | null; canDelete: boolean; canMove: boolean;
} {
  const allRead = s.readTargets.every(e => !e.labelIds?.includes("UNREAD"));
  return {
    pin: s.pinned ? "unpin" : "pin",
    archive: s.archived ? "unarchive" : "archive",
    read: s.readTargets.length === 0 ? null : allRead ? "unread" : "read",
    canDelete: !isChatActionRestricted("delete", s.emails),
    canMove: !isChatActionRestricted("move", s.emails),
  };
}

// ---- 指の操作 ----

// 長押し（下からのメニュー。選択モード中は選ぶ／外す）までの時間と、長押し・タップとみなす指のずれ
export const LONG_PRESS_MS = 500;
export const TAP_SLOP = 10;

// 指が動きすぎて長押しをやめるか
export function movedBeyondSlop(dx: number, dy: number, slop: number = TAP_SLOP): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return true;
  return Math.hypot(dx, dy) > slop;
}

// 一覧の左右の端の幅。ここから横に動かしたときはアドレスのタブの切り替え、それより内側は行のスワイプ
export const LIST_EDGE_ZONE = 40;

// 横に動かし始めた指を、どちらが受けるか。
// - 行のスワイプが使えない（選択モード中・行の外・PC のマウス）ときは、タブの切り替え（使えれば）
// - 両方使えるときは、一覧の左右の端（LIST_EDGE_ZONE）から始めたらタブの切り替え、内側なら行
export function horizontalSwipeOwner(s: { startX: number; width: number; onRow: boolean; rowSwipe: boolean; tabSwipe: boolean }): "row" | "tabs" | null {
  const row = s.rowSwipe && s.onRow;
  if (!row) return s.tabSwipe ? "tabs" : null;
  if (!s.tabSwipe) return "row";
  const edge = Math.min(LIST_EDGE_ZONE, s.width / 4);
  return s.startX < edge || s.startX > s.width - edge ? "tabs" : "row";
}

// 左スワイプで出すボタン（既読／未読・その他）1つの幅と、開いたときの行のずれ
export const ROW_ACTION_WIDTH = 76;
export const ROW_REVEAL = ROW_ACTION_WIDTH * 2;

// 指の移動量（dx。左が負）を行のずれにする。open は左のボタンを開いた状態から動かしたとき。
// 右（アーカイブ）は行の幅まで、左はボタンの幅を超えた分に抵抗をつける
export function rowSwipeOffset(dx: number, width: number, open: boolean): number {
  if (!Number.isFinite(dx) || width <= 0) return open ? -ROW_REVEAL : 0;
  const v = (open ? -ROW_REVEAL : 0) + dx;
  if (v >= 0) return Math.min(v, width);
  if (v >= -ROW_REVEAL) return v;
  return Math.max(-width, -ROW_REVEAL + (v + ROW_REVEAL) * 0.3);
}

// 指を離したとき：右へ幅の35％を超えたか速く払ったらアーカイブ、左へボタンの半分を超えたか速く払ったらボタンを開く。
// 戻す向きに速く払ったとき・それ以外は戻す
export function rowSwipeEnd(offset: number, width: number, velocity: number): "archive" | "open" | "close" {
  if (!Number.isFinite(offset) || width <= 0) return "close";
  const v = Number.isFinite(velocity) ? velocity : 0;
  if (offset > 0) {
    if (v < -0.5) return "close";
    return offset > width * 0.35 || (v > 0.5 && offset > 40) ? "archive" : "close";
  }
  if (offset < 0) {
    if (v > 0.5) return "close";
    return offset < -ROW_REVEAL / 2 || (v < -0.5 && offset < -20) ? "open" : "close";
  }
  return "close";
}
