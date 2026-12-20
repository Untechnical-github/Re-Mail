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

// 検索バーの条件（2026-12-20。検索画面と同じく、欄と∨で選んだ下書きを「検索」ボタンか Enter で当てる。当てた条件で一致・ハイライト・本文の取得をする）。
// 対象は件名・本文だけ（宛先名・アドレスはこの画面では探さない）
export type FindBarTarget = "subject" | "body";
export const FIND_BAR_TARGETS: readonly FindBarTarget[] = ["subject", "body"];
export const FIND_BAR_TARGET_LABELS: Record<FindBarTarget, string> = { subject: "件名", body: "本文" };
export type FindBarConditions = { keyword: string; subject: boolean; body: boolean; boxes: Record<FindBarBoxKey, boolean>; direction: FindBarDirection };

export function sameFindBarConditions(a: FindBarConditions, b: FindBarConditions): boolean {
  return a.keyword === b.keyword && a.subject === b.subject && a.body === b.body && a.direction === b.direction
    && (Object.keys(a.boxes) as FindBarBoxKey[]).every(k => a.boxes[k] === b.boxes[k]);
}

export function canRunFindBar(c: FindBarConditions): boolean {
  return !!c.keyword.trim() && (c.subject || c.body);
}

// ∨の中のチェック（対象・場所）。どちらも検索画面と同じ CheckList で、全部なら∨に「すべて」
export function findBarTargetsOf(c: FindBarConditions): FindBarTarget[] {
  return FIND_BAR_TARGETS.filter(t => c[t]);
}
export function findBarBoxesOf(c: FindBarConditions): Exclude<FindBarBoxKey, "sent">[] {
  return FIND_BAR_BOX_CHOICES.map(([k]) => k).filter(k => c.boxes[k]);
}
export function findBarPickLabel<T>(picked: readonly T[], all: readonly T[], labelOf: (x: T) => string): string {
  if (picked.length === 0) return "なし";
  return picked.length === all.length ? "すべて" : picked.map(labelOf).join("・");
}
