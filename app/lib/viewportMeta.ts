// viewport の meta（README §14.3）。Safari のツールバーの下にもコンテンツを表示するため、
// どの書き換えでも viewport-fit=cover を落とさない。メールの詳細・添付のプレビューでは
// 独自のピンチズームと競合しないよう一時的に拡大を止め、閉じたら通常の形へ戻す。
export const VIEWPORT_CONTENT = "width=device-width, initial-scale=1, viewport-fit=cover";
export const LOCKED_VIEWPORT_CONTENT = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";

// 開く直前に拡大を止めた状態でモーダル側が元の値を読むことがあるため、
// 復元時は拡大を止める指定だけを取り除き、viewport-fit=cover を必ず付け直す。
export function restoredViewportContent(original: string): string {
  const parts = original
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^(maximum-scale|user-scalable|viewport-fit)\s*=/i.test(part));
  if (!parts.some((part) => /^width\s*=/i.test(part))) parts.unshift("width=device-width");
  if (!parts.some((part) => /^initial-scale\s*=/i.test(part))) parts.push("initial-scale=1");
  parts.push("viewport-fit=cover");
  return parts.join(", ");
}
