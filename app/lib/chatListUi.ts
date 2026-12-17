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

// アクションバーのタブごとの向き（ui.tsx の ActionBar。一覧・トークで共通。2026-12-17）：
// アーカイブタブでは「アーカイブ」ではなく常に「アーカイブ解除」、ゴミ箱タブでは「削除」は押せない
// （ゴミ箱の中のメールはそれ以上削除できない）。ほかのタブは今までどおり
// （選んだチャットがすべてアーカイブ済みのときだけ「アーカイブ解除」）
export function actionBarTabState(activeChatTab: string, allChatsArchived: boolean): { unarchive: boolean; deleteDisabled: boolean } {
  return { unarchive: activeChatTab === "archive" || allChatsArchived, deleteDisabled: activeChatTab === "trash" };
}

// ---- 指の操作 ----

// 長押し（そのまま選択モードに入る。選択モード中は選ぶ／外す）までの時間と、長押し・タップとみなす指のずれ
export const LONG_PRESS_MS = 500;
export const TAP_SLOP = 10;

// 指が動きすぎて長押しをやめるか
export function movedBeyondSlop(dx: number, dy: number, slop: number = TAP_SLOP): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return true;
  return Math.hypot(dx, dy) > slop;
}

// 長押しドラッグ選択で指が一度でも進んだ範囲（visited）に、開始行（anchor）から
// 今の指の行（current）までを足す。速く滑らせて間の行を飛ばしても範囲として含める
export function extendDragSelectVisited(visited: readonly string[], rows: readonly string[], anchor: string, current: string): string[] {
  const from = rows.indexOf(anchor);
  const to = rows.indexOf(current);
  if (from < 0 || to < 0) return [...visited];
  const next = [...visited];
  const seen = new Set(next);
  for (const room of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) {
    if (!seen.has(room)) { seen.add(room); next.push(room); }
  }
  return next;
}

// 長押しドラッグ選択：長押し開始行（anchor）から今の指の行（current）までの範囲を、
// 長押しした行と同じ向き（選ぶ／外す）にそろえる。
// 選ぶ向きでは、指が一度進んでから戻った範囲（visited のうち今の範囲の外）は、
// ドラッグ開始前から選ばれていたものも含めて解除する。指が進んでいない範囲は開始前の選択（base）のまま。
// 外す向きでは今の範囲だけを外し、指を戻した分は開始前の状態に戻る。
// 開始位置を越えれば反対側の範囲になる
export function dragSelectRange(base: readonly string[], rows: readonly string[], anchor: string, current: string, selecting: boolean, visited: readonly string[] = []): string[] {
  const from = rows.indexOf(anchor);
  const to = rows.indexOf(current);
  if (from < 0 || to < 0) return [...base];
  const range = new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1));
  if (!selecting) return base.filter(id => !range.has(id));
  const visitedSet = new Set(visited);
  const next = base.filter(id => range.has(id) || !visitedSet.has(id));
  const seen = new Set(next);
  for (const room of range) if (!seen.has(room)) { seen.add(room); next.push(room); }
  return next;
}

// 長押しドラッグ選択中の自動スクロール量（1フレーム分）。一覧の上下の端から edge px 以内で、
// 端に近いほど速く（最大 max px）。端から離れていれば 0
export function edgeScrollStep(y: number, top: number, bottom: number, edge = 72, max = 18): number {
  if (![y, top, bottom].every(Number.isFinite) || bottom <= top || edge <= 0 || max <= 0) return 0;
  if (y < top + edge) return -Math.ceil(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.ceil(max * Math.min(1, (y - (bottom - edge)) / edge));
  return 0;
}

// 一覧の横スライドで動かすタブの並び（uiPrefs.swipeTabs）。アドレスタブ・種類タブ・どちらも動かさない。
// 動かすタブが無い（none、または切り替え先が2つ未満）ときは null。選択モード中は呼ぶ側で切り替えない
export function swipeTabKeys(mode: "address" | "kind" | "none", addressTabs: readonly string[], kindTabs: readonly string[]): readonly string[] | null {
  const keys = mode === "address" ? addressTabs : mode === "kind" ? kindTabs : null;
  return keys && keys.length > 1 ? keys : null;
}
