// 検索モーダルの「スター付き」「重要」「ラベル」の条件（README §14.7）。
// ラベルはアカウントごとに選ぶ（ユーザーのラベルの ID はアカウントごとに違うため）。選んだラベルはすべて付いているメール（Gmail の label: をつなげたのと同じ）。
// どこかのアカウントでラベルを選んだら、ラベルを選んでいないアカウントのメールは出さない（そのアカウントには同じラベルが無いため）
import type { Email } from "../types/email";
import { IMPORTANT_LABEL_ID, STARRED_LABEL_ID, isUserLabelId } from "./gmailLabels";

export type SearchMarks = { starred: boolean; important: boolean; labels: Record<string, string[]> };
export const EMPTY_SEARCH_MARKS: SearchMarks = { starred: false, important: false, labels: {} };
export const MAX_SEARCH_LABELS = 10;

const selectedAccounts = (m: SearchMarks) => Object.entries(m.labels).filter(([, ids]) => ids.length > 0);

export function hasSearchMarks(m: SearchMarks): boolean {
  return m.starred || m.important || selectedAccounts(m).length > 0;
}

// アカウントを小文字でそろえて引く
function labelsFor(m: SearchMarks, account: string): string[] {
  const a = account.toLowerCase();
  return selectedAccounts(m).find(([k]) => k.toLowerCase() === a)?.[1] || [];
}

export function emailMatchesMarks(e: Pick<Email, "labelIds" | "accountId">, m: SearchMarks, defaultAccount: string): boolean {
  const has = (id: string) => !!e.labelIds?.includes(id);
  if (m.starred && !has(STARRED_LABEL_ID)) return false;
  if (m.important && !has(IMPORTANT_LABEL_ID)) return false;
  if (selectedAccounts(m).length === 0) return true;
  const want = labelsFor(m, e.accountId || defaultAccount);
  return want.length > 0 && want.every(has);
}

// ラベルを選んだら、検索するのはそのアカウントだけ
export function accountsForMarks(m: SearchMarks, accounts: readonly string[]): string[] {
  if (selectedAccounts(m).length === 0) return [...accounts];
  return accounts.filter(a => labelsFor(m, a).length > 0);
}

// Gmail で探すときの labelIds（messages.list の labelIds。すべて付いたもの）
export function marksLabelIds(m: SearchMarks, account: string): string[] {
  const ids: string[] = [];
  if (m.starred) ids.push(STARRED_LABEL_ID);
  if (m.important) ids.push(IMPORTANT_LABEL_ID);
  ids.push(...labelsFor(m, account).filter(isUserLabelId));
  return [...new Set(ids)].slice(0, MAX_SEARCH_LABELS);
}

// 同じ条件で Gmail を二度探さないためのキー
export function marksKey(m: SearchMarks): string {
  return JSON.stringify([m.starred, m.important, selectedAccounts(m).map(([a, ids]) => [a.toLowerCase(), [...ids].sort()]).sort()]);
}

// ラベルを1つ選ぶ／外す（そのアカウントのもの。上限まで）
export function toggleSearchLabel(m: SearchMarks, account: string, id: string): SearchMarks {
  const cur = labelsFor(m, account);
  const next = cur.includes(id) ? cur.filter(x => x !== id) : cur.length >= MAX_SEARCH_LABELS ? cur : [...cur, id];
  const labels = Object.fromEntries(Object.entries(m.labels).filter(([k]) => k.toLowerCase() !== account.toLowerCase()));
  if (next.length > 0) labels[account] = next;
  return { ...m, labels };
}
