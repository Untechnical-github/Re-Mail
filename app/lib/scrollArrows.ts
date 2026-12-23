// タブバーが見切れているときの左右の矢印（マウスのある端末だけ。2026-12-23 本人指示。components/ScrollArrows.tsx）。
// どちら側に見切れた分があるかと、1回押したときに動かす量

/** 端の誤差（小数の幅で1px足りないことがある）はこの分まで見切れていないとみなす */
export const SCROLL_ARROW_SLACK = 1;
/** 1回押して動かす量：見えている幅の半分（少しずつ）。狭すぎ・広すぎにならないよう上下を決める */
export const SCROLL_ARROW_STEP_MIN = 80;
export const SCROLL_ARROW_STEP_MAX = 320;

/** 左・右に見切れた分があるか（あれば、その側に矢印を出す） */
export function scrollArrowSides(scrollLeft: number, scrollWidth: number, clientWidth: number): { left: boolean; right: boolean } {
  if (![scrollLeft, scrollWidth, clientWidth].every(Number.isFinite) || clientWidth <= 0) return { left: false, right: false };
  return {
    left: scrollLeft > SCROLL_ARROW_SLACK,
    right: scrollLeft + clientWidth < scrollWidth - SCROLL_ARROW_SLACK,
  };
}

/** 矢印を1回押したときに横へ動かす量（px。正の数） */
export function scrollArrowStep(clientWidth: number): number {
  if (!Number.isFinite(clientWidth) || clientWidth <= 0) return SCROLL_ARROW_STEP_MIN;
  return Math.min(SCROLL_ARROW_STEP_MAX, Math.max(SCROLL_ARROW_STEP_MIN, Math.round(clientWidth / 2)));
}
