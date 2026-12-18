import { describe, expect, it } from "vitest";
import { createMenuHistory } from "./menuHistory";
import { isSearchEntry, searchResume, type SearchResumeEntry } from "./searchResume";

const entry = (): SearchResumeEntry => ({
  modal: { type: "search", targetMode: "all_chats", targets: [] },
  fields: {
    keyword: "請求", targetPick: null, advanced: { conditionSets: [] }, mode: "contains", applied: null, sortOrder: "newest",
    boxes: ["inbox"], addrPick: null, tabPick: null, expandedAllSections: {}, view: "results",
  },
});

describe("searchResume", () => {
  it("戻ると決めたあとの1回だけ取り出せる", () => {
    searchResume.clear();
    searchResume.save(entry());
    expect(searchResume.arm()).toMatchObject({ type: "search" });
    expect(searchResume.take()?.fields.keyword).toBe("請求");
    expect(searchResume.take()).toBeNull();
  });
  it("戻ると決めずに検索を開いたら、残っていた分は捨てる", () => {
    searchResume.clear();
    searchResume.save(entry());
    expect(searchResume.take()).toBeNull();
    expect(searchResume.arm()).toBeNull();
  });
  it("残していなければ戻さない", () => {
    searchResume.clear();
    expect(searchResume.arm()).toBeNull();
  });
  it("メールのモーダルの印は1回で使い切り、clear で消える", () => {
    searchResume.setEmailOverlay(true);
    expect(searchResume.takeEmailOverlay()).toBe(true);
    expect(searchResume.takeEmailOverlay()).toBe(false);
    searchResume.setEmailOverlay(true);
    searchResume.clear();
    expect(searchResume.takeEmailOverlay()).toBe(false);
  });
  it("戻った先が検索の記録（結果画面・検索を開いた記録）のときだけ検索へ戻す", () => {
    expect(isSearchEntry({ action: "menu" })).toBe(true);
    expect(isSearchEntry({ action: "modal", page: "search" })).toBe(true);
    expect(isSearchEntry({ chat: "x" })).toBe(false);
    expect(isSearchEntry({ action: "findbar" })).toBe(false);
    expect(isSearchEntry(null)).toBe(false);
  });
});

describe("menuHistory.enter の adopt", () => {
  it("adopt なら履歴を積み足さず、閉じるときは戻す", () => {
    const pushed: number[] = []; let backs = 0;
    const h = createMenuHistory({ push: () => pushed.push(1), back: () => { backs++; } });
    const done = h.enter(() => {}, { adopt: true });
    expect(pushed.length).toBe(0);
    expect(h.openCount()).toBe(1);
    done();
    expect(backs).toBe(1);
  });
});
