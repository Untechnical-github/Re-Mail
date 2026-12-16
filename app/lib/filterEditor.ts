import type { ConditionSet, TextRule } from "./filterMatch";

// フィルター編集モーダル（README §14.8。2026-12-16）の判定。
// キーワードの＋は、前の入力欄に何か入っているときだけ押せる（空の欄を増やさない）
export function canAddKeywordRule(rules: readonly TextRule[]): boolean {
  return rules.length > 0 && rules[rules.length - 1].keyword.trim().length > 0;
}

// 編集中の条件セット（draft）を、確定済みのセット一覧へ当てた「いま保存される形」。
// editingIndex があればその位置を置き換え（空なら外す）、無ければ末尾に足す（空なら足さない）
export function effectiveConditionSets(sets: readonly ConditionSet[], draft: ConditionSet, editingIndex: number | null): ConditionSet[] {
  const empty = Object.keys(draft).length === 0;
  if (editingIndex === null) return empty ? [...sets] : [...sets, draft];
  const next = [...sets];
  if (empty) next.splice(editingIndex, 1);
  else next[editingIndex] = draft;
  return next;
}
