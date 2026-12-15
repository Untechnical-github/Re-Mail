import { describe, expect, it, vi } from "vitest";
import { createMenuHistory } from "./menuHistory";

const make = () => {
  const env = { push: vi.fn(), back: vi.fn() };
  return { env, h: createMenuHistory(env) };
};

describe("menuHistory", () => {
  it("開くと履歴を1つ積む", () => {
    const { env, h } = make();
    h.enter(() => {});
    expect(env.push).toHaveBeenCalledTimes(1);
    expect(h.openCount()).toBe(1);
  });
  it("戻るキー：メニューだけ閉じ、他の処理には渡さない", () => {
    const { env, h } = make();
    const close = vi.fn();
    h.enter(close);
    expect(h.handlePop()).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(env.back).not.toHaveBeenCalled();
    expect(h.openCount()).toBe(0);
  });
  it("戻るキーで閉じたあとの後始末は何もしない（履歴を二重に戻さない）", () => {
    const { env, h } = make();
    const done = h.enter(() => {});
    h.handlePop();
    done();
    expect(env.back).not.toHaveBeenCalled();
    expect(h.handlePop()).toBe(false);
  });
  it("ボタンなどで閉じたら履歴を戻し、そのときの popstate は読み飛ばす", () => {
    const { env, h } = make();
    const done = h.enter(() => {});
    done();
    expect(env.back).toHaveBeenCalledTimes(1);
    expect(h.handlePop()).toBe(true);
    expect(h.handlePop()).toBe(false);
  });
  it("メニューが無いときの popstate は渡す", () => {
    expect(make().h.handlePop()).toBe(false);
  });
  it("2つ重なったら新しいほうから閉じる", () => {
    const { h } = make();
    const a = vi.fn(), b = vi.fn();
    h.enter(a); h.enter(b);
    h.handlePop();
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
  });
  it("画面全体を閉じるとき（×）は、開いている数を返して捨て、あとで閉じても履歴を戻さない", () => {
    const { env, h } = make();
    const close = vi.fn();
    const done = h.enter(close);
    h.enter(() => {});
    expect(h.discardAll()).toBe(2);
    done();
    expect(env.back).not.toHaveBeenCalled();
    expect(h.openCount()).toBe(0);
    expect(h.handlePop()).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });
});
