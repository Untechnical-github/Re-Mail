// メッセージ画面の検索（FindBar）の絞り込み（README §14.4）。場所の選択肢に「送信済み」は無く、代わりに方向（送信／受信）で絞る
// （検索・タブの条件と同じ考え方。advancedConditions.ts の searchBoxesWithSent と direction）。純粋関数だけ
import type { FindBarBoxKey } from "./filterMatch";

export type FindBarDirection = "all" | "received" | "sent";

export const FIND_BAR_BOX_CHOICES: readonly (readonly [Exclude<FindBarBoxKey, "sent">, string])[] = [["inbox", "受信箱"], ["archive", "アーカイブ"], ["spam", "迷惑"], ["trash", "ゴミ箱"]];
export const FIND_BAR_DIRECTION_CHOICES: readonly (readonly [FindBarDirection, string])[] = [["all", "すべて"], ["received", "受信"], ["sent", "送信"]];

// 開いた直後の絞り込み。場所は受信箱だけ（アーカイブ・迷惑メール・ゴミ箱は既定で外す。選べば設定にかかわらず出す。2026-12-18）。送信済みは場所では選べないので常に通し、
// 一覧に送信済みを出していないときは今までどおり送ったメールを除く（方向＝受信）。出しているときは方向＝すべて
export function initialFindBar(shown: Record<FindBarBoxKey, boolean>): { boxes: Record<FindBarBoxKey, boolean>; direction: FindBarDirection } {
  return { boxes: { inbox: shown.inbox, archive: false, spam: false, trash: false, sent: true }, direction: shown.sent ? "all" : "received" };
}

// 方向の判定（isOwn は自分が送ったメールか）
export function matchesFindBarDirection(direction: FindBarDirection, isOwn: boolean): boolean {
  return direction === "all" || (direction === "sent" ? isOwn : !isOwn);
}
