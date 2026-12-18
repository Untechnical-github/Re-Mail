import { describe, expect, it } from "vitest";
import { isDocumentScrollElement, scrollMetricsOf, scrollTopOf, setScrollTopOf, type ScrollElement, type ScrollWindow } from "./scrollPosition";

const fakeWindow = (): ScrollWindow & { calls: [number, number][] } => {
  const calls: [number, number][] = [];
  return {
    scrollY: 320,
    innerHeight: 700,
    calls,
    scrollTo(x: number, y: number) { calls.push([x, y]); },
    document: { documentElement: { scrollHeight: 2400, dataset: {} } },
  };
};

describe("scrollPosition（文書スクロールと枠内スクロールの位置）", () => {
  it("通常の要素は要素自身の scrollTop を読み書きする", () => {
    const el: ScrollElement = { scrollTop: 120, clientHeight: 500, scrollHeight: 900 };
    const win = fakeWindow();
    expect(isDocumentScrollElement(el)).toBe(false);
    expect(scrollTopOf(el, win)).toBe(120);
    setScrollTopOf(el, 40, win);
    expect(el.scrollTop).toBe(40);
    expect(win.calls).toEqual([]);
    expect(scrollMetricsOf(el, win)).toEqual({ scrollTop: 40, clientHeight: 500, scrollHeight: 900 });
  });

  it("文書スクロールの要素は window の位置を読み書きする", () => {
    const el: ScrollElement = { scrollTop: 0, clientHeight: 2400, scrollHeight: 2400, dataset: { documentScroll: "1" } };
    const win = fakeWindow();
    expect(isDocumentScrollElement(el)).toBe(true);
    expect(scrollTopOf(el, win)).toBe(320);
    setScrollTopOf(el, 800, win);
    expect(win.calls).toEqual([[0, 800]]);
    expect(el.scrollTop).toBe(0);
    expect(scrollMetricsOf(el, win)).toEqual({ scrollTop: 320, clientHeight: 700, scrollHeight: 2400 });
    // プログラムからのスクロールである印が付く（ナビバーの表示切り替えで無視するため）
    expect(win.document?.documentElement.dataset.rmProgrammaticScrollY).toBe("800");
  });
});
