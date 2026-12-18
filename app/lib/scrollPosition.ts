// スクロール位置の読み書き（README §14.3）。
// スマホの新しいUIでは、Safari のツールバーがスクロールで隠れるよう、画面の中の枠ではなく
// 文書（window）自体をスクロールさせる。その画面の要素には data-document-scroll="1" を付け、
// 位置の保存・復元・追加読み込みの判定はここを通して window の位置を読む。
// それ以外（PC・もともとのUI）は従来どおり要素自身の scrollTop。
export type ScrollElement = {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  dataset?: { documentScroll?: string };
};
export type ScrollWindow = {
  scrollY: number;
  innerHeight: number;
  scrollTo: (x: number, y: number) => void;
  document?: { documentElement: { scrollHeight: number; dataset: Record<string, string> } };
};

export function isDocumentScrollElement(el: ScrollElement | null | undefined): boolean {
  return el?.dataset?.documentScroll === "1";
}

function winOf(win?: ScrollWindow): ScrollWindow | undefined {
  return win ?? (typeof window !== "undefined" ? (window as unknown as ScrollWindow) : undefined);
}

export function scrollTopOf(el: ScrollElement, win?: ScrollWindow): number {
  if (!isDocumentScrollElement(el)) return el.scrollTop;
  return winOf(win)?.scrollY ?? 0;
}

// 位置の復元など、プログラムから文書をスクロールしたことを印す。
// ナビバーの表示・非表示は利用者のスクロールだけで切り替えるため、直後の scroll イベントを無視する材料にする
export function markProgrammaticDocumentScroll(y: number, win?: ScrollWindow): void {
  const w = winOf(win);
  const root = w?.document?.documentElement;
  if (!root) return;
  root.dataset.rmProgrammaticScrollAt = String(Date.now());
  root.dataset.rmProgrammaticScrollY = String(Math.round(y));
}

export function setScrollTopOf(el: ScrollElement, value: number, win?: ScrollWindow): void {
  if (!isDocumentScrollElement(el)) {
    el.scrollTop = value;
    return;
  }
  const w = winOf(win);
  if (!w) return;
  markProgrammaticDocumentScroll(value, w);
  w.scrollTo(0, value);
}

export function scrollMetricsOf(el: ScrollElement, win?: ScrollWindow): { scrollTop: number; clientHeight: number; scrollHeight: number } {
  if (!isDocumentScrollElement(el)) {
    return { scrollTop: el.scrollTop, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight };
  }
  const w = winOf(win);
  return {
    scrollTop: w?.scrollY ?? 0,
    clientHeight: w?.innerHeight ?? 0,
    scrollHeight: w?.document?.documentElement.scrollHeight ?? el.scrollHeight,
  };
}
