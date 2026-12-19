import { describe, expect, it } from "vitest";
import { createNavTabHistory } from "./navTabHistory";

// 履歴の積み重ね（index が今の位置）。go は popstate を後で送る（ブラウザと同じく非同期）
const setup = () => {
  const stack: object[] = [{ home: true }];
  let index = 0;
  let pops = 0;
  let timerFn: (() => void) | null = null;
  const h = createNavTabHistory({
    go: (d) => { index = Math.max(0, index + d); pops++; },
    replace: (s) => { stack[index] = s; },
    push: (s) => { stack.length = index + 1; stack.push(s); index++; },
    setTimer: (fn) => { timerFn = fn; return 1; },
    clearTimer: () => { timerFn = null; },
  });
  const push = (s: object) => { stack.length = index + 1; stack.push(s); index++; };
  // 届いた popstate を処理する（navTabHistory が取らなかった数を返す）
  const deliver = () => { let other = 0; while (pops > 0) { pops--; if (!h.handlePop()) other++; } return other; };
  return { h, push, deliver, now: () => stack.slice(0, index + 1), fireTimer: () => timerFn?.() };
};
const search = { action: "modal", page: "search" };
const settings = (d: number) => ({ action: "modal", page: "settings", settingsDepth: d });

describe("navTabHistory", () => {
  it("積んだ分が無ければ、今の記録を移った先のタブの記録に差し替えてすぐ切り替える", () => {
    const t = setup();
    t.push(search);
    let applied = 0;
    t.h.switchTab(0, [settings(0), settings(1)], () => { applied++; });
    expect(applied).toBe(1);
    expect(t.now()).toEqual([{ home: true }, settings(0), settings(1)]);
    expect(t.deliver()).toBe(0);
  });

  it("前のタブの中の画面・シートの分は戻り終わってから差し替え、戻り終わりの popstate はほかへ渡さない", () => {
    const t = setup();
    t.push(settings(0)); t.push(settings(1)); t.push(settings(2)); t.push({ action: "menu" });
    let applied = 0;
    t.h.switchTab(3, [search], () => { applied++; });
    expect(applied).toBe(0);
    expect(t.h.isPending()).toBe(true);
    expect(t.deliver()).toBe(0);
    expect(applied).toBe(1);
    expect(t.h.isPending()).toBe(false);
    // 戻るは検索の最初の画面からホームへ（設定の記録は残らない）
    expect(t.now()).toEqual([{ home: true }, search]);
  });

  it("戻っている途中にもう一度切り替えたら、行き先だけを差し替える（もう一度は戻さない）", () => {
    const t = setup();
    t.push(search); t.push({ action: "menu" });
    const done: string[] = [];
    t.h.switchTab(1, [settings(0)], () => done.push("settings"));
    t.h.switchTab(0, [search], () => done.push("search"));
    expect(t.deliver()).toBe(0);
    expect(done).toEqual(["search"]);
    expect(t.now()).toEqual([{ home: true }, search]);
  });

  it("戻っている途中にホームを押したら、タブの最初の記録も戻してホームへ", () => {
    const t = setup();
    t.push(settings(0)); t.push(settings(1));
    const done: string[] = [];
    t.h.switchTab(1, [search], () => done.push("search"));
    t.h.switchTab(0, [], () => done.push("home"));
    expect(t.deliver()).toBe(0);
    expect(t.deliver()).toBe(0);
    expect(done).toEqual(["home"]);
    expect(t.now()).toEqual([{ home: true }]);
  });

  it("popstate が来なくても、待つのをやめて切り替え、あとから来たふつうの戻るは取らない", () => {
    const t = setup();
    t.push(search); t.push({ action: "menu" });
    let applied = 0;
    t.h.switchTab(1, [settings(0)], () => { applied++; });
    t.fireTimer();
    expect(applied).toBe(1);
    expect(t.h.handlePop()).toBe(false);
  });

  it("関係ない popstate は取らない", () => {
    const t = setup();
    expect(t.h.handlePop()).toBe(false);
  });
});
