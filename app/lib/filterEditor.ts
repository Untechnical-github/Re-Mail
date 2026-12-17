import type { TextRule } from "./filterMatch";

// フィルター編集モーダル（README §14.8。2026-12-16）の判定。
// キーワードの＋は、前の入力欄に何か入っているときだけ押せる（空の欄を増やさない）
export function canAddKeywordRule(rules: readonly TextRule[]): boolean {
  return rules.length > 0 && rules[rules.length - 1].keyword.trim().length > 0;
}

