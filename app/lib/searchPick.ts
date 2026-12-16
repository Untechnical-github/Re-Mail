// 検索の∨の複数選択（README §14.7。2026-12-16）。選択肢の左のチェックボックスで選び、既定は全部選んだ状態（null）。
// 全部選んだら∨に「すべて」と出し、条件にしない。最後の1つは外せない（何も選ばない＝何も出ない、を作らない）。
// 選択肢があとから増えても（追加したタブ・読み込んだアドレス）、全部選んでいる間は null のままなので新しい選択肢も選ばれる

// いま選んでいるもの（null は全部。消えた選択肢は落とし、何も残らなければ全部）
export function pickedOf<T>(current: readonly T[] | null, all: readonly T[]): T[] {
  if (!current) return [...all];
  const kept = all.filter(x => current.includes(x));
  return kept.length > 0 ? kept : [...all];
}

export function isAllPicked<T>(current: readonly T[] | null, all: readonly T[]): boolean {
  return pickedOf(current, all).length === all.length;
}

// 1つを付け外しした次の選択（全部になったら null。最後の1つは外さない。選択肢に無いものは無視）
export function togglePick<T>(current: readonly T[] | null, all: readonly T[], x: T): T[] | null {
  if (!all.includes(x)) return current ? [...current] : null;
  const cur = pickedOf(current, all);
  const next = cur.includes(x) ? cur.filter(y => y !== x) : all.filter(y => cur.includes(y) || y === x);
  if (next.length === 0) return cur.length === all.length ? null : cur;
  return next.length === all.length ? null : next;
}

// ∨に出す文字（全部なら「すべて」、それ以外は選んだものを「・」でつなぐ）
export function pickSummary<T>(current: readonly T[] | null, all: readonly T[], labelOf: (x: T) => string): string {
  const p = pickedOf(current, all);
  return p.length === all.length ? "すべて" : p.map(labelOf).join("・");
}

// 条件にする値：全部なら [] （絞らない）、それ以外は選んだもの
export function pickFilter<T>(current: readonly T[] | null, all: readonly T[]): T[] {
  return isAllPicked(current, all) ? [] : pickedOf(current, all);
}
