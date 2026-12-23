// トーク画面の見た目と指の操作の純粋な判定（README §14.4。app/components/TalkView.tsx）。
// 吹き出しの形・
// 指の操作の分け方と離したときの結果。設定のメッセージの「ジェスチャー」（uiPrefs.talkSwipe。2026-12-23）が
// 「チャットを移動」なら画面の左端からの右スワイプで一覧へ戻り、ほかの横スライドで一覧の前後のチャットへ移る、
// 「メッセージを操作」なら吹き出しの右・左スライドで選んだ操作、「何もしない」なら横スライドを受けない
import { actionBarTabState } from "./chatListUi";
import type { MsgSwipeAction, TalkSwipe } from "./uiPrefs";

// ---- 吹き出し ----

// 角丸は20px（rounded-bubble）、尻尾の側（自分は右下、相手は左下）だけ小さくする
export function bubbleCornerClass(isMe: boolean): string {
  return isMe ? "rounded-bubble rounded-br-md" : "rounded-bubble rounded-bl-md";
}

// ---- 指の操作 ----

// 画面の左端のこの幅から右へ動かしたら一覧へ戻る（スマホだけ）
export const EDGE_BACK_ZONE = 24;

// チャットを移動のとき、横に動かし始めた指をどちらが受けるか（縦のスクロール・文字の選択の邪魔をしない）。
// - 左端（EDGE_BACK_ZONE）から右へ始めたら一覧へ戻る（使えるときだけ）
// - ほかは前後のチャットへの移動（使えるときだけ。選択モード中などは使わない）
export function talkSwipeOwner(s: { startX: number; dx: number; edgeBack: boolean; chatMove: boolean }): "back" | "chat" | null {
  if (!Number.isFinite(s.startX) || !Number.isFinite(s.dx) || s.dx === 0) return null;
  if (s.dx > 0 && s.startX < EDGE_BACK_ZONE && s.edgeBack) return "back";
  return s.chatMove ? "chat" : null;
}

// 設定の「ジェスチャー」ごとに、横に動かし始めた指をどちらが受けるか。
// - チャットを移動（既定）：一覧へ戻る・前後のチャットへ移る（talkSwipeOwner）。吹き出しの右スワイプで返信はしない（2026-12-23 本人指示）
// - メッセージを操作：吹き出しの上から始めたら、右・左どちらへでも吹き出しの操作（使えるときだけ。左端から始めても一覧へは戻らない）
// - 何もしない：受けない
export function talkSwipeOwnerFor(mode: TalkSwipe | undefined, s: { startX: number; dx: number; onBubble: boolean; edgeBack: boolean; replySwipe: boolean; chatMove: boolean }): "back" | "chat" | "msg" | null {
  const m = mode ?? "chat";
  if (m === "chat") return talkSwipeOwner(s);
  if (m === "none" || !Number.isFinite(s.dx) || s.dx === 0) return null;
  return s.onBubble && s.replySwipe ? "msg" : null;
}

// 吹き出しの操作になるまでのずれと、それを超えたあとの抵抗・止まる位置
export const REPLY_TRIGGER = 64;
export const REPLY_MAX = 96;

// 指の移動量を吹き出しのずれにする（右へ。REPLY_TRIGGER を超えた分は抵抗をつけ、REPLY_MAX で止める）
export function replySwipeOffset(dx: number): number {
  if (!Number.isFinite(dx) || dx <= 0) return 0;
  if (dx <= REPLY_TRIGGER) return dx;
  return Math.min(REPLY_MAX, REPLY_TRIGGER + (dx - REPLY_TRIGGER) * 0.3);
}

// ---- メッセージを操作（吹き出しの右・左スライド） ----
// 実際に行う操作（選択モードのアクションバーで1通を選んだときと同じ向き。ui.tsx の ActionBar）
export type MsgSwipeAct = "forward" | "reply" | "read" | "unread" | "star" | "unstar" | "important" | "unimportant" | "labels" | "move" | "archive" | "unarchive" | "delete";
// 右・左へのスライドに選んだ操作を、そのメールで行う向きにする。使えないときは null：
// 既読は Gmail と既読を同期しているときだけ（すでに既読なら未読にする）、スター・重要は付いていれば外す、
// アーカイブはアーカイブタブなら解除、削除はゴミ箱タブでは使えない。送った直後の仮のメール（fake-）は Gmail に無いので、返信・転送のほかは使えない
export function msgSwipeAct(choice: MsgSwipeAction, s: { id: string; labelIds?: readonly string[]; activeChatTab: string; readSyncOn: boolean }): MsgSwipeAct | null {
  if (choice === "none") return null;
  if (choice === "forward" || choice === "reply") return choice;
  if (s.id.startsWith("fake-")) return null;
  const labels = s.labelIds || [];
  const tab = actionBarTabState(s.activeChatTab, false);
  if (choice === "read") return s.readSyncOn ? (labels.includes("UNREAD") ? "read" : "unread") : null;
  if (choice === "star") return labels.includes("STARRED") ? "unstar" : "star";
  if (choice === "important") return labels.includes("IMPORTANT") ? "unimportant" : "important";
  if (choice === "archive") return tab.unarchive ? "unarchive" : "archive";
  if (choice === "delete") return tab.deleteDisabled ? null : "delete";
  return choice;
}
// 吹き出しのずれ（右へ＝正）。返信のスライドと同じ量で動かし、その向きの操作が無いときは抵抗をつけて少しだけ動かす
export function msgSwipeOffset(dx: number, hasRight: boolean, hasLeft: boolean): number {
  if (!Number.isFinite(dx) || dx === 0) return 0;
  const sign = dx > 0 ? 1 : -1;
  const has = dx > 0 ? hasRight : hasLeft;
  return sign * (has ? replySwipeOffset(Math.abs(dx)) : Math.min(REPLY_TRIGGER, Math.abs(dx)) * 0.15);
}
// 離したとき：その向きに操作があり、ずれが REPLY_TRIGGER に届いていればその向き（右へ "right"、左へ "left"）、ほかは戻すだけ（null）
export function msgSwipeEnd(offset: number, hasRight: boolean, hasLeft: boolean): "right" | "left" | null {
  if (!Number.isFinite(offset) || Math.abs(offset) < REPLY_TRIGGER) return null;
  if (offset > 0) return hasRight ? "right" : null;
  return hasLeft ? "left" : null;
}

// 一覧へ戻るスワイプの画面のずれ（0〜幅）
export function backSwipeOffset(dx: number, width: number): number {
  if (!Number.isFinite(dx) || width <= 0) return 0;
  return Math.max(0, Math.min(width, dx));
}

// 離したとき：幅の35％を超えたか速く払ったら戻る。戻す向きに速く払ったとき・それ以外は元の位置へ
export function backSwipeEnd(offset: number, width: number, velocity: number): "back" | "cancel" {
  if (!Number.isFinite(offset) || width <= 0 || offset <= 0) return "cancel";
  const v = Number.isFinite(velocity) ? velocity : 0;
  if (v < -0.3) return "cancel";
  return offset > width * 0.35 || (v > 0.5 && offset > 40) ? "back" : "cancel";
}

// ---- チャットを移動（前後のチャットへ） ----
// 指を左へ＝一覧で次（下）のチャット、右へ＝前（上）のチャット。並びは一覧に今出ているもの（開いているタブ・アドレスのタブ）
export function adjacentRoom<T>(list: readonly T[], current: T | null, dir: "prev" | "next"): T | null {
  if (current == null) return null;
  const i = list.indexOf(current);
  if (i < 0) return null;
  return list[dir === "next" ? i + 1 : i - 1] ?? null;
}
// 画面のずれ（右へ＝正。-幅〜幅）。その向きに移るチャットが無いときは抵抗をつけて少しだけ動かす
export function chatMoveOffset(dx: number, width: number, hasPrev: boolean, hasNext: boolean): number {
  if (!Number.isFinite(dx) || dx === 0 || !(width > 0)) return 0;
  const sign = dx > 0 ? 1 : -1;
  const has = dx > 0 ? hasPrev : hasNext;
  const d = Math.min(width, Math.abs(dx));
  return sign * (has ? d : Math.min(REPLY_TRIGGER, d) * 0.15);
}
// 離したとき：その向きにチャットがあり、幅の35％を超えたか速く払ったら移る（右へ "prev"、左へ "next"）。戻す向きに速く払ったとき・それ以外は元の位置へ（null）
export function chatMoveEnd(offset: number, width: number, velocity: number, hasPrev: boolean, hasNext: boolean): "prev" | "next" | null {
  if (!Number.isFinite(offset) || !(width > 0) || offset === 0) return null;
  const sign = offset > 0 ? 1 : -1;
  if (!(sign > 0 ? hasPrev : hasNext)) return null;
  const v = (Number.isFinite(velocity) ? velocity : 0) * sign;
  if (v < -0.3) return null;
  const d = Math.abs(offset);
  if (!(d > width * 0.35 || (v > 0.5 && d > 40))) return null;
  return sign > 0 ? "prev" : "next";
}

// 「メールの本文を表示」がオフのときにトークの吹き出しへ出す抜粋（Gmail の冒頭〔snippet〕を整えたもの）。
// snippet が無いメール（送った直後の仮のメールなど）は、いまある本文の冒頭だけにする。本文を取っているかは問わない（取っても全文は出さない）
export const EXCERPT_MAX = 200;
export function mailExcerpt(email: { snippet?: string; body?: string }, clean: (text: string) => string): string {
  const base = email.snippet ? clean(email.snippet) : (email.body || "");
  if (!base) return "";
  const cut = base.length > EXCERPT_MAX ? base.slice(0, EXCERPT_MAX) : base;
  return cut.endsWith("…") ? cut : `${cut}…`;
}
