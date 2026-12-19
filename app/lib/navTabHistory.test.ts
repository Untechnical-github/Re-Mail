import { describe, expect, it } from "vitest";
import { afterPaint, createNavTabHistory, navTabStart, nextSettingsStage } from "./navTabHistory";
import type { SettingsPage } from "../types/mail";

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

describe("navTabStart（ナビバーで移るときに積む記録と開く画面）", () => {
  const deep: SettingsPage[] = [{ page: "root" }, { page: "operation" }, { page: "tabs" }];
  it("設定の深い画面から出し直すときも、積むのは最初の画面の記録1つで、残りは後で積む", () => {
    const s = navTabStart("settings", deep, null);
    expect(s.entry).toEqual(settings(0));
    expect(s.modal).toEqual({ type: "settings", targetMode: "all_chats", targets: [], navDepth: 1, settingsStack: [deep[0]], settingsPending: deep.slice(1) });
  });
  it("最初の画面だけ・覚えていないときは残りを持たない", () => {
    expect(navTabStart("settings", [{ page: "root" }], null).modal).toEqual({ type: "settings", targetMode: "all_chats", targets: [], navDepth: 1, settingsStack: [{ page: "root" }] });
    expect(navTabStart("settings", null, null).modal).toEqual({ type: "settings", targetMode: "all_chats", targets: [], navDepth: 1 });
  });
  it("検索は結果専用画面を覚えているときだけ、条件の画面のあとで結果へ進む印を付ける", () => {
    expect(navTabStart("search", null, "results")).toEqual({ entry: search, modal: { type: "search", targetMode: "all_chats", targets: [], navDepth: 1, searchResultsPending: true } });
    expect(navTabStart("search", null, "conditions").modal).toEqual({ type: "search", targetMode: "all_chats", targets: [], navDepth: 1 });
    expect(navTabStart("search", null, null).modal).toEqual({ type: "search", targetMode: "all_chats", targets: [], navDepth: 1 });
  });
});

describe("nextSettingsStage（設定の残りの画面を1つ進める）", () => {
  const a: SettingsPage = { page: "operation" };
  const b: SettingsPage = { page: "tabs" };
  it("1画面ずつ深さ付きの記録を積み、最後で残りを消す", () => {
    const m0 = navTabStart("settings", [{ page: "root" }, a, b], null).modal;
    const s1 = nextSettingsStage(m0)!;
    expect(s1.state).toEqual(settings(1));
    expect(s1.modal.settingsStack).toEqual([{ page: "root" }, a]);
    expect(s1.modal.settingsPending).toEqual([b]);
    const s2 = nextSettingsStage(s1.modal)!;
    expect(s2.state).toEqual(settings(2));
    expect(s2.modal.settingsStack).toEqual([{ page: "root" }, a, b]);
    expect(s2.modal.settingsPending).toBeUndefined();
    expect(s2.modal.navDepth).toBe(1);
    expect(nextSettingsStage(s2.modal)).toBeNull();
  });
  it("復元の印（sid）は記録にも付ける。設定以外・残りが空なら何もしない", () => {
    expect(nextSettingsStage({ type: "settings", targetMode: "all_chats", targets: [], historySid: "x", settingsStack: [{ page: "root" }], settingsPending: [a] })!.state).toEqual({ ...settings(1), sid: "x" });
    expect(nextSettingsStage({ type: "settings", targetMode: "all_chats", targets: [], settingsPending: [] })).toBeNull();
    expect(nextSettingsStage({ type: "search", targetMode: "all_chats", targets: [] })).toBeNull();
    expect(nextSettingsStage(null)).toBeNull();
  });
});

describe("afterPaint（今の画面を描き終えてから呼ぶ）", () => {
  const paintEnv = () => {
    let frames: (() => void)[] = [];
    let timer: (() => void) | null = null;
    return {
      env: {
        raf: (fn: () => void) => { frames.push(fn); return frames.length; },
        cancelRaf: () => { frames = []; },
        setTimer: (fn: () => void) => { timer = fn; return 1; },
        clearTimer: () => { timer = null; },
      },
      frame: () => { const f = frames; frames = []; f.forEach(fn => fn()); },
      fireTimer: () => timer?.(),
      timerSet: () => timer !== null,
    };
  };
  it("2つ目の描画の前に1回だけ呼び、待つのをやめるタイマーも止める", () => {
    const p = paintEnv();
    let n = 0;
    afterPaint(() => { n++; }, p.env);
    p.frame();
    expect(n).toBe(0);
    p.frame();
    expect(n).toBe(1);
    expect(p.timerSet()).toBe(false);
    p.frame(); p.fireTimer();
    expect(n).toBe(1);
  });
  it("描画が来ない（裏のタブ）ときはタイマーで呼ぶ", () => {
    const p = paintEnv();
    let n = 0;
    afterPaint(() => { n++; }, p.env);
    p.fireTimer();
    expect(n).toBe(1);
    p.frame(); p.frame();
    expect(n).toBe(1);
  });
  it("取り消したら呼ばない", () => {
    const p = paintEnv();
    let n = 0;
    const cancel = afterPaint(() => { n++; }, p.env);
    p.frame();
    cancel();
    p.frame(); p.fireTimer();
    expect(n).toBe(0);
  });
});
