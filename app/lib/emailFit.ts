// HTML メールの本文の「自然な幅」と、開いた直後に全体が収まる倍率を求める純粋関数。
// scrollWidth は body の右の余白（padding）や、はみ出した子の右端を含まないことがあるため、
// 子要素の右端の実測値＋右の余白も候補に入れ、最大を採る（小さく見積もると右側が見切れる）。

/** 子要素を調べる数の上限（巨大なメールでも測定を止めない） */
export const MAX_MEASURED_ELEMENTS = 3000;

export type NaturalWidthInput = {
  /** body.scrollWidth */
  bodyScrollWidth: number;
  /** documentElement.scrollWidth */
  rootScrollWidth: number;
  /** 子要素の右端（body 左端からの距離）の最大。測れなければ 0 */
  maxChildRight: number;
  /** body の右 padding（子の右端の外側に残す幅） */
  bodyPaddingRight: number;
};

const finite = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0);

/** 本文の自然な幅（px、最小 1） */
export function naturalContentWidth(i: NaturalWidthInput): number {
  const withPadding = finite(i.maxChildRight) > 0 ? finite(i.maxChildRight) + finite(i.bodyPaddingRight) : 0;
  return Math.max(1, Math.ceil(Math.max(finite(i.bodyScrollWidth), finite(i.rootScrollWidth), withPadding)));
}

/** 開いた直後の倍率：全体の幅が枠に収まる（拡大はしない。0.01 〜 1） */
export function fitScaleFor(frameWidth: number, naturalWidth: number): number {
  const f = finite(frameWidth);
  const n = Math.max(1, finite(naturalWidth));
  if (f === 0) return 1;
  return Math.max(0.01, Math.min(1, f / n));
}

/** 測り直したあとの倍率：まだ拡大していない（前回の「全体が収まる倍率」のまま）なら新しい倍率に合わせ、拡大済みなら保つ（新しい倍率未満にはしない） */
export function refitScale(current: number, prevFit: number, newFit: number): number {
  if (current <= prevFit * 1.001) return newFit;
  return Math.max(newFit, current);
}
