// トーク画面の見た目と指の操作の純粋な判定（README §14.4。app/components/TalkView.tsx）。
// 吹き出しの形・1通のメッセージに出す操作（選択モードのアクションバーと同じ決まり）・
// 指の操作（吹き出しの右スワイプで返信、画面の左端からの右スワイプで一覧へ戻る）の分け方と離したときの結果
import type { Email } from "../types/email";
import { getFindBarBoxKey, isActionBoxRestricted } from "./filterMatch";

// ---- 吹き出し ----

// 角丸は20px（rounded-bubble）、尻尾の側（自分は右下、相手は左下）だけ小さくする
export function bubbleCornerClass(isMe: boolean): string {
  return isMe ? "rounded-bubble rounded-br-md" : "rounded-bubble rounded-bl-md";
}

// ---- 1通のメッセージの操作（長押しメニュー。ui.tsx の ActionBar と同じ決まり） ----

type MailLike = Pick<Email, "labelIds" | "isMe">;

// 既読／未読はどちらに切り替えるか、アーカイブ・削除・移動はそのメールの場所で使えるか（filterMatch.ts の isActionBoxRestricted）
export function messageMenuActions(mail: MailLike): { read: "read" | "unread"; canArchive: boolean; canDelete: boolean; canMove: boolean } {
  const box = getFindBarBoxKey(mail);
  return {
    read: mail.labelIds?.includes("UNREAD") ? "read" : "unread",
    canArchive: !isActionBoxRestricted("archive", box),
    canDelete: !isActionBoxRestricted("delete", box),
    canMove: !isActionBoxRestricted("move", box),
  };
}

// ---- 指の操作 ----

// 画面の左端のこの幅から右へ動かしたら一覧へ戻る（スマホだけ）。それより内側で吹き出しを右へ動かしたら返信
export const EDGE_BACK_ZONE = 24;

// 横に動かし始めた指を、どちらが受けるか。右（dx > 0）へ動かしたときだけ受け、左へは何もしない（縦のスクロール・文字の選択の邪魔をしない）。
// - 左端（EDGE_BACK_ZONE）から始めたら一覧へ戻る（使えるときだけ）
// - それより内側で吹き出しの上から始めたら返信（使えるときだけ。選択モード中は使わない）
export function talkSwipeOwner(s: { startX: number; dx: number; onBubble: boolean; edgeBack: boolean; replySwipe: boolean }): "back" | "reply" | null {
  if (!Number.isFinite(s.startX) || !Number.isFinite(s.dx) || s.dx <= 0) return null;
  if (s.startX < EDGE_BACK_ZONE) return s.edgeBack ? "back" : null;
  return s.onBubble && s.replySwipe ? "reply" : null;
}

// 返信になるまでの吹き出しのずれと、それを超えたあとの抵抗・止まる位置
export const REPLY_TRIGGER = 64;
export const REPLY_MAX = 96;

// 指の移動量を吹き出しのずれにする（左へは動かさない。REPLY_TRIGGER を超えた分は抵抗をつけ、REPLY_MAX で止める）
export function replySwipeOffset(dx: number): number {
  if (!Number.isFinite(dx) || dx <= 0) return 0;
  if (dx <= REPLY_TRIGGER) return dx;
  return Math.min(REPLY_MAX, REPLY_TRIGGER + (dx - REPLY_TRIGGER) * 0.3);
}

// 離したとき：ずれが REPLY_TRIGGER に届いていれば返信、届いていなければ戻すだけ
export function replySwipeEnd(offset: number): "reply" | "cancel" {
  return Number.isFinite(offset) && offset >= REPLY_TRIGGER ? "reply" : "cancel";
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
