// 検索の「タブ」の条件（README §14.7。2026-12-16 にカテゴリ・スター・重要マーク・ラベルの条件の代わりに置いた）。
// 一覧の種類のタブ（個人・グループ・プロモーション・ソーシャル・フォーラム・新着・OTP・スター付き・重要・追加したタブ）をチェックボックスで複数選ぶ（既定は全部＝絞らない。lib/searchPick.ts）。
// 非表示にしたタブも選べる。選んだタブのどれかに出るチャット（宛先名・アドレスの結果）と、どれかのタブで見えるメール
// （そのタブのチャットのメールのうち、タブの対象メール。lib/chatTabEmails.ts と同じ判定）だけを結果に出す
import type { TabEmailFilter } from "./chatTabEmails";

export const BUILTIN_SEARCH_TABS = [
  ["individual", "個人チャット"], ["group", "グループチャット"], ["archive", "アーカイブ"], ["spam", "迷惑メール"], ["trash", "ゴミ箱"], ["promotions", "プロモーション"], ["social", "ソーシャル"], ["forums", "フォーラム"], ["updates", "新着"],
  ["otp", "OTP"], ["starred", "スター付き"], ["important", "重要"], ["unread", "未読"], ["attachment", "添付"],
] as const;

export type SearchTabChoice = { value: string; label: string };

// 選べるタブ：種類のタブ（非表示のものは「（非表示）」を添える）、追加したタブ
export function searchTabChoices(custom: readonly { value: string; label: string }[], hidden: readonly string[], labelTabs: readonly { value: string; label: string }[] = []): SearchTabChoice[] {
  return [
    ...BUILTIN_SEARCH_TABS.map(([value, label]) => ({ value, label: hidden.includes(value) ? `${label}（非表示）` : label })),
    ...labelTabs.map(c => ({ value: c.value, label: hidden.includes(c.value) ? `${c.label}（非表示）` : c.label })),
    ...custom.map(c => ({ value: c.value, label: c.label })),
  ];
}

// チャット（宛先名・アドレスの結果）が選んだタブのどれかに出るか。tabs が空（全部選んだ）なら問わない
export function roomInSearchTabs(tabs: readonly string[], room: string, roomsOf: (tab: string) => ReadonlySet<string>): boolean {
  return tabs.length === 0 || tabs.some(t => roomsOf(t).has(room));
}

// メール（件名・本文の結果）が選んだタブのどれかで見えるか：そのタブのチャットのメールで、タブの対象メール（filter が null なら全メール）
export function emailInSearchTabs<E>(tabs: readonly string[], room: string | undefined, email: E, roomsOf: (tab: string) => ReadonlySet<string>, filterOf: (tab: string) => TabEmailFilter<E>): boolean {
  if (tabs.length === 0) return true;
  if (!room) return false;
  return tabs.some(t => { if (!roomsOf(t).has(room)) return false; const f = filterOf(t); return !f || f(email); });
}
