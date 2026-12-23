// PC のキーボードショートカットの判定（Ctrl/⌘ + A・F。Shift・Alt が付いたものは別の操作なので扱わない）

type KeyLike = { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; isComposing?: boolean };

function isModKey(e: KeyLike, letter: string): boolean {
  if (e.isComposing || e.shiftKey || e.altKey) return false;
  if (!(e.ctrlKey || e.metaKey)) return false;
  return e.key.toLowerCase() === letter;
}

export const isSelectAllKey = (e: KeyLike): boolean => isModKey(e, "a");
export const isFindKey = (e: KeyLike): boolean => isModKey(e, "f");

// 文字を入力する欄（入力欄・検索欄など）の中では、ブラウザ標準の動き（欄の中の全選択など）を残す
export function isTextEntryTarget(t: unknown): boolean {
  const el = t as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toUpperCase();
  return tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT";
}
