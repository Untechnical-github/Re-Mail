// 検索の「タブ」の条件（README §14.7。2026-12-16 にカテゴリ・スター・重要マーク・ラベルの条件の代わりに置いた）。
// 一覧の種類のタブ（個人・グループ・プロモーション・OTP・スター付き・重要・追加したタブ）から1つ選ぶ（既定は指定なし）。
// 非表示にしたタブも選べる。そのタブに出るチャット（宛先名・アドレスの結果）と、そのタブで見えるメール
// （そのタブのチャットのメールのうち、タブの対象メール。lib/chatTabEmails.ts と同じ判定）だけを結果に出す
import type { TabEmailFilter } from "./chatTabEmails";

export const BUILTIN_SEARCH_TABS = [
  ["individual", "個人チャット"], ["group", "グループチャット"], ["promotions", "プロモーション"],
  ["otp", "OTP"], ["starred", "スター付き"], ["important", "重要"],
] as const;

export type SearchTabChoice = { value: string; label: string };

// 選べるタブ：先頭は「指定しない」（値 ""）、続けて種類のタブ（非表示のものは「（非表示）」を添える）、追加したタブ
export function searchTabChoices(custom: readonly { value: string; label: string }[], hidden: readonly string[]): SearchTabChoice[] {
  return [
    { value: "", label: "指定しない" },
    ...BUILTIN_SEARCH_TABS.map(([value, label]) => ({ value, label: hidden.includes(value) ? `${label}（非表示）` : label })),
    ...custom.map(c => ({ value: c.value, label: c.label })),
  ];
}

// 選んだタブがいまも選べるか（追加したタブが消えたら、指定しないに戻す）
export function validSearchTab(tab: string, choices: readonly SearchTabChoice[]): string {
  return choices.some(c => c.value === tab) ? tab : "";
}

// チャット（宛先名・アドレスの結果）がそのタブに出るか。タブを選んでいなければ問わない
export function roomInSearchTab(tab: string, room: string, tabRooms: ReadonlySet<string>): boolean {
  return !tab || tabRooms.has(room);
}

// メール（件名・本文の結果）がそのタブで見えるか：そのタブのチャットのメールで、タブの対象メール（filter が null なら全メール）
export function emailInSearchTab<E>(tab: string, room: string | undefined, email: E, tabRooms: ReadonlySet<string>, filter: TabEmailFilter<E>): boolean {
  if (!tab) return true;
  if (!room || !tabRooms.has(room)) return false;
  return !filter || filter(email);
}
