import { describe, expect, it } from "vitest";
import { CHAT_EXIT_MAX_STEPS, canStepBackFrom, chatEntry, createChatExitHistory } from "./chatExitHistory";

type Entry = { state: unknown; hash: string };

// 履歴の積み重ね（index が今の位置）。back は popstate を後で送る（ブラウザと同じく非同期）
const setup = (entries: Entry[]) => {
  let index = entries.length - 1;
  let pops = 0;
  let backs = 0;
  let timerFn: (() => void) | null = null;
  let fallbacks = 0;
  const h = createChatExitHistory({
    back: () => { index = Math.max(0, index - 1); pops++; backs++; },
    setTimer: (fn) => { timerFn = fn; return 1; },
    clearTimer: () => { timerFn = null; },
  });
  // 届いた popstate を順に処理する。chatExitHistory が渡した（useMailApp の処理へ進む）記録を返す
  const deliver = () => {
    const passed: Entry[] = [];
    while (pops > 0) { pops--; const e = entries[index]; if (!h.handlePop(e.state, e.hash)) passed.push(e); }
    return passed;
  };
  return {
    h, deliver,
    exit: (sender: string) => h.exit(sender, entries[index].state, () => { fallbacks++; }),
    index: () => index, backs: () => backs, fallbacks: () => fallbacks, fireTimer: () => timerFn?.(),
  };
};
const list: Entry = { state: null, hash: "" };
const chat = (room: string): Entry => ({ state: chatEntry(room), hash: "#chat" });
const action = (a: string, hash = "#chat"): Entry => ({ state: { action: a }, hash });

describe("chatExitHistory", () => {
  it("チャットの記録だけなら1つ戻り、着いた一覧の記録は popstate の処理へ渡す（ブラウザの戻ると同じ）", () => {
    const t = setup([list, chat("a")]);
    t.exit("a");
    expect(t.deliver()).toEqual([list]);
    expect(t.index()).toBe(0);
    expect(t.h.isActive()).toBe(false);
    expect(t.fallbacks()).toBe(0);
  });

  it("検索バー・選択モード・モーダルの記録が重なっていても、チャットの外の記録まで続けて戻る（途中の popstate は渡さない）", () => {
    const t = setup([list, chat("a"), action("findbar"), action("select"), action("modal")]);
    t.exit("a");
    expect(t.deliver()).toEqual([list]);
    expect(t.backs()).toBe(4);
    expect(t.index()).toBe(0);
  });

  it("検索結果から開いたチャットは、検索結果の記録に着いたところで止まる（そこから検索結果へ戻すのは popstate の処理）", () => {
    const results = action("menu", "");
    const t = setup([list, action("modal", ""), results, chat("a"), action("findbar")]);
    t.exit("a");
    expect(t.deliver()).toEqual([results]);
    expect(t.index()).toBe(2);
  });

  it("下に別のチャットの記録があれば、そこで止めて処理へ渡す（ブラウザの戻ると同じく一覧へ）", () => {
    const other = chat("b");
    const t = setup([list, other, chat("a")]);
    t.exit("a");
    expect(t.deliver()).toEqual([other]);
  });

  it("同じチャットの記録が重なっていても、まとめて戻る", () => {
    const t = setup([list, chat("a"), chat("a")]);
    t.exit("a");
    expect(t.deliver()).toEqual([list]);
    expect(t.backs()).toBe(2);
  });

  it("印の無いチャットの記録（戻るとサイトの外へ出るかもしれない）からは戻らず、直接一覧へ戻す", () => {
    const t = setup([{ state: { chat: "a" }, hash: "#chat" }]);
    t.exit("a");
    expect(t.backs()).toBe(0);
    expect(t.fallbacks()).toBe(1);
  });

  it("途中で印の無いチャットの記録に着いたら、そこで戻るのをやめて直接一覧へ戻す", () => {
    const t = setup([{ state: { chat: "a" }, hash: "#chat" }, action("findbar")]);
    t.exit("a");
    expect(t.deliver()).toEqual([]);
    expect(t.backs()).toBe(1);
    expect(t.fallbacks()).toBe(1);
    expect(t.h.isActive()).toBe(false);
  });

  it("記録が無い（state が空）ときは戻らず、直接一覧へ戻す", () => {
    const t = setup([{ state: null, hash: "#chat" }]);
    t.exit("a");
    expect(t.backs()).toBe(0);
    expect(t.fallbacks()).toBe(1);
  });

  it("popstate が来なければ、待つのをやめて直接一覧へ戻す", () => {
    const t = setup([list, chat("a")]);
    t.exit("a");
    t.fireTimer();
    expect(t.fallbacks()).toBe(1);
    expect(t.h.isActive()).toBe(false);
  });

  it("続けて戻るのは上限まで。超えたら直接一覧へ戻す", () => {
    const entries = [list, chat("a"), ...Array.from({ length: CHAT_EXIT_MAX_STEPS + 5 }, () => action("findbar"))];
    const t = setup(entries);
    t.exit("a");
    expect(t.deliver()).toEqual([]);
    expect(t.backs()).toBe(CHAT_EXIT_MAX_STEPS);
    expect(t.fallbacks()).toBe(1);
  });

  it("上限ちょうどで外の記録に着けば、普通に処理へ渡す", () => {
    const entries = [list, chat("a"), ...Array.from({ length: CHAT_EXIT_MAX_STEPS - 1 }, () => action("findbar"))];
    const t = setup(entries);
    t.exit("a");
    expect(t.deliver()).toEqual([list]);
    expect(t.backs()).toBe(CHAT_EXIT_MAX_STEPS);
    expect(t.fallbacks()).toBe(0);
  });

  it("戻っている途中にもう一度押しても、重ねて戻らない", () => {
    const t = setup([list, chat("a"), action("findbar")]);
    t.exit("a");
    t.exit("a");
    expect(t.backs()).toBe(1);
    expect(t.deliver()).toEqual([list]);
  });

  it("戻っていないときの popstate（ブラウザの戻る）は取らない", () => {
    const t = setup([list, chat("a")]);
    expect(t.h.handlePop(chatEntry("a"), "#chat")).toBe(false);
  });
});

describe("canStepBackFrom", () => {
  it("アプリが積んだ記録だけ戻ってよい", () => {
    expect(canStepBackFrom(chatEntry("a"))).toBe(true);
    expect(canStepBackFrom({ action: "select" })).toBe(true);
    expect(canStepBackFrom({ chat: "a" })).toBe(false);
    expect(canStepBackFrom(null)).toBe(false);
    expect(canStepBackFrom({})).toBe(false);
  });
});
