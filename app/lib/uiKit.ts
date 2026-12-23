// 内製部品（app/components/kit.tsx）の純粋な判定。README §14.1。
// 選択・メニューのキーボード操作、チェックボックスの3つの状態、バッジの数の出し方

export type CheckState = "all" | "some" | "none";

// チェックボックスの aria-checked（一部だけ＝"mixed"）
export function ariaChecked(state: CheckState | boolean): boolean | "mixed" {
  if (state === "some") return "mixed";
  return state === true || state === "all";
}

// 選択の行の印を出さない設定（uiPrefs.showChoiceMarks オフ）での行の背景。選んでいる＝bg-active（開いているチャットと同じ）、
// 一部だけ＝それより弱い bg-active/50、無し＝""（呼び出し側でホバーの色を足す）
export function choicePickedBg(state: CheckState | boolean): string {
  const s: CheckState = state === true ? "all" : state === false ? "none" : state;
  return s === "all" ? "bg-active" : s === "some" ? "bg-active/50" : "";
}
// 印を出すか（既定オン。false のときだけ出さない）
export const showsChoiceMarks = (prefs: { showChoiceMarks?: boolean }): boolean => prefs.showChoiceMarks !== false;

export type NavKey = "ArrowDown" | "ArrowUp" | "Home" | "End";
export function isNavKey(key: string): key is NavKey {
  return key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End";
}

// 選択・メニューで矢印キー／Home／End を押したときの次の項目。使えない項目は飛ばし、端では反対の端へ回る。
// 使える項目が無ければ -1。current が範囲外（まだ何も選んでいない）なら、下向きは最初、上向きは最後の使える項目
export function moveIndex(items: readonly { disabled?: boolean }[], current: number, key: NavKey): number {
  const n = items.length;
  const usable = (i: number) => !items[i]?.disabled;
  if (n === 0) return -1;
  if (key === "Home" || key === "End") {
    for (let k = 0; k < n; k++) {
      const i = key === "Home" ? k : n - 1 - k;
      if (usable(i)) return i;
    }
    return -1;
  }
  const step = key === "ArrowDown" ? 1 : -1;
  const start = current >= 0 && current < n ? current : (step === 1 ? -1 : n);
  for (let k = 1; k <= n; k++) {
    const i = (((start + step * k) % n) + n) % n;
    if (usable(i)) return i;
  }
  return -1;
}

// バッジに出す数（0 以下・数でないときは出さない。上限を超えたら「99+」）
export const BADGE_MAX = 99;
export function badgeLabel(count: number, max: number = BADGE_MAX): string {
  if (!Number.isFinite(count) || count <= 0) return "";
  const n = Math.floor(count);
  return n > max ? `${max}+` : String(n);
}

// 検索できる選択（Select の searchable）：選択肢の文字に、入力を含むものだけ残す（大文字小文字・前後の空白は無視。空なら全部）。
// 入力の長さには上限を置く（MAX_OPTION_SEARCH）
export const MAX_OPTION_SEARCH = 60;
export function filterOptions<T extends { text?: string }>(options: readonly T[], query: string): T[] {
  const q = query.trim().slice(0, MAX_OPTION_SEARCH).toLowerCase();
  if (!q) return [...options];
  return options.filter(o => (o.text ?? "").toLowerCase().includes(q));
}

// 選択（Select）の PC の一覧を置く位置（画面に固定して重ねる）。ボタンの下に入らなければ、広いほう（上か下）に出して高さを縮める。
// 一覧は body に出すので、スクロールする箱（overflow）に切られず、後ろの欄の下にも隠れない（2026-12-15）
export const POPOVER_GAP = 4;
export const POPOVER_MARGIN = 8;
export function popoverPlacement(
  anchor: { top: number; bottom: number; left: number; width: number },
  viewportHeight: number,
  maxHeight: number,
): { top?: number; bottom?: number; left: number; width: number; maxHeight: number } {
  const below = viewportHeight - anchor.bottom - POPOVER_GAP - POPOVER_MARGIN;
  const above = anchor.top - POPOVER_GAP - POPOVER_MARGIN;
  if (below >= maxHeight || below >= above) {
    return { top: anchor.bottom + POPOVER_GAP, left: anchor.left, width: anchor.width, maxHeight: Math.max(0, Math.min(maxHeight, below)) };
  }
  return { bottom: viewportHeight - anchor.top + POPOVER_GAP, left: anchor.left, width: anchor.width, maxHeight: Math.max(0, Math.min(maxHeight, above)) };
}

// 重なったシート・モーダルの順番（後ろほど上）。Esc・×・戻るキーは、いちばん上の1枚だけを閉じ、下のものは閉じない
export function createOverlayStack<T>() {
  const items: T[] = [];
  return {
    push(item: T): void { items.push(item); },
    /** 閉じたものを取り除く（上にあるものも下にあるものも、他は動かさない） */
    remove(item: T): void { const i = items.lastIndexOf(item); if (i >= 0) items.splice(i, 1); },
    top(): T | undefined { return items[items.length - 1]; },
    size(): number { return items.length; },
  };
}

// 選択（∨）の選択肢の出し方：設定・検索などシートの中では、画面の大きさによらず「モーダルの上のモーダル」にする
export function selectUsesModal(insideSheet: boolean): boolean {
  return insideSheet;
}
