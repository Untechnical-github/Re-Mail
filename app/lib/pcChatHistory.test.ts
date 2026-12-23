import { describe, expect, it } from "vitest";
import { chatEntry } from "./chatExitHistory";
import { createPcChatHistory, pcChatOpenOp } from "./pcChatHistory";

const room = "user@example.com";

describe("pcChatOpenOp", () => {
  it("ホーム（印の無い記録・記録なし）の上には積む", () => {
    expect(pcChatOpenOp(null, "")).toBe("push");
    expect(pcChatOpenOp({}, "")).toBe("push");
    expect(pcChatOpenOp({ __NA: true }, "")).toBe("push");
  });

  it("開いているチャットの記録の上で別のチャットへ移るときは置き換える（戻るで前のチャットへ戻らない）", () => {
    expect(pcChatOpenOp(chatEntry(room), "#chat")).toBe("replace");
    expect(pcChatOpenOp(chatEntry(room), "#chat", { replaceHistory: true })).toBe("replace");
  });

  it("#chat の無いチャットの記録（古い記録）はホームと同じには扱わない", () => {
    expect(pcChatOpenOp(chatEntry(room), "")).toBeNull();
  });

  it("検索・設定の画面の記録の上では触らない（置き換え・検索からでも）", () => {
    const page = { action: "modal", page: "search" };
    expect(pcChatOpenOp(page, "")).toBeNull();
    expect(pcChatOpenOp(page, "", { replaceHistory: true })).toBeNull();
    expect(pcChatOpenOp(page, "", { fromSearch: true })).toBeNull();
    expect(pcChatOpenOp({ action: "modal", page: "settings", settingsDepth: 0 }, "#chat")).toBeNull();
  });

  it("閉じたモーダルの記録は、置き換えを頼まれたときだけチャットの記録にする", () => {
    expect(pcChatOpenOp({ action: "modal" }, "", { replaceHistory: true })).toBe("replace");
    expect(pcChatOpenOp({ action: "modal" }, "")).toBeNull();
  });

  it("もともとのUIで検索を閉じて開いたときは、検索・結果画面の記録の上に積む", () => {
    expect(pcChatOpenOp({ action: "modal" }, "", { fromSearch: true })).toBe("push");
    expect(pcChatOpenOp({ action: "menu" }, "", { fromSearch: true })).toBe("push");
  });

  it("メニュー・検索バー・選択モードの記録の上では積まない", () => {
    expect(pcChatOpenOp({ action: "menu" }, "")).toBeNull();
    expect(pcChatOpenOp({ action: "findbar" }, "#chat")).toBeNull();
    expect(pcChatOpenOp({ action: "select" }, "")).toBeNull();
  });
});

describe("createPcChatHistory", () => {
  it("記録が無ければ、戻っても閉じない", () => {
    const h = createPcChatHistory();
    expect(h.handlePop("")).toBeNull();
  });

  it("チャットの記録より前（#chat の無い記録）へ戻ったら1回だけ閉じる", () => {
    const h = createPcChatHistory();
    h.mark();
    expect(h.handlePop("")).toEqual({ quiet: false });
    expect(h.isActive()).toBe(false);
    expect(h.handlePop("")).toBeNull();
  });

  it("チャットの記録の上の記録（#chat を引き継ぐ）へ戻っただけなら閉じない", () => {
    const h = createPcChatHistory();
    h.mark();
    expect(h.handlePop("#chat")).toBeNull();
    expect(h.isActive()).toBe(true);
  });

  it("「＜」：今の記録が積んだチャットの記録なら戻り、着いた先は quiet（検索へ戻さない）", () => {
    const h = createPcChatHistory();
    h.mark();
    expect(h.closeByButton(chatEntry(room), "#chat")).toBe(true);
    expect(h.handlePop("")).toEqual({ quiet: true });
    // 次にブラウザの戻るで閉じたときは quiet を引き継がない
    h.mark();
    expect(h.handlePop("")).toEqual({ quiet: false });
  });

  it("「＜」：上にほかの記録がある・印が無い・積んでいないときは戻らず、記録の扱いもやめる", () => {
    const cases: [unknown, string][] = [
      [{ action: "modal", page: "search" }, "#chat"],
      [{ chat: room }, "#chat"],
      [chatEntry(room), ""],
    ];
    for (const [state, hash] of cases) {
      const h = createPcChatHistory();
      h.mark();
      expect(h.closeByButton(state, hash)).toBe(false);
      expect(h.handlePop("")).toBeNull();
    }
    const h = createPcChatHistory();
    expect(h.closeByButton(chatEntry(room), "#chat")).toBe(false);
  });
});
