import { beforeEach, describe, expect, it } from "vitest";
import { navPageMemory, type NavScrollEnv } from "./navPageMemory";
import type { SearchResumeFields } from "./searchResume";

const fields = (): SearchResumeFields => ({
  keyword: "請求", targetPick: null, advanced: { conditionSets: [] }, mode: "contains", applied: null,
  boxes: ["inbox"], addrPick: null, tabPick: null, expandedAllSections: {}, view: "results",
});
const env = (scrollY: number, boxes: { name?: string; top: number }[] = []) => {
  const scrolledTo: number[] = [];
  const els = boxes.map(b => ({ scrollTop: b.top, dataset: { navScroll: b.name } }));
  const e: NavScrollEnv = { scrollY, scrollTo: (_x, y) => { scrolledTo.push(y); }, boxes: () => els };
  return { e, els, scrolledTo };
};

describe("navPageMemory", () => {
  beforeEach(() => navPageMemory.clear());

  it("検索の条件・結果と設定の積み重ねを、開き直すまで（何度でも）覚えている", () => {
    expect(navPageMemory.search()).toBeNull();
    navPageMemory.saveSearch(fields());
    expect(navPageMemory.search()?.keyword).toBe("請求");
    expect(navPageMemory.search()?.view).toBe("results");
    navPageMemory.saveSettingsStack([{ page: "root" }, { page: "display" }]);
    expect(navPageMemory.settingsStack()).toEqual([{ page: "root" }, { page: "display" }]);
  });

  it("設定の積み重ねが空・無しなら覚えない（最初の画面から出す）", () => {
    navPageMemory.saveSettingsStack([{ page: "root" }, { page: "tabs" }]);
    navPageMemory.saveSettingsStack([]);
    expect(navPageMemory.settingsStack()).toBeNull();
    navPageMemory.saveSettingsStack(undefined);
    expect(navPageMemory.settingsStack()).toBeNull();
  });

  it("文書スクロールの位置を戻す。覚えていなければ上端から", () => {
    const fresh = env(0);
    expect(navPageMemory.restoreScroll("search", true, fresh.e)).toBe(0);
    expect(fresh.scrolledTo).toEqual([0]);
    navPageMemory.captureScroll("search", true, env(1234.6).e);
    expect(navPageMemory.documentScrollOf("search")).toBe(1235);
    const back = env(0);
    expect(navPageMemory.restoreScroll("search", true, back.e)).toBe(1235);
    expect(back.scrolledTo).toEqual([1235]);
    // 画面ごとに分ける
    expect(navPageMemory.documentScrollOf("settings")).toBe(0);
  });

  it("枠の中のスクロールは枠の名前ごとに戻し、文書は動かさない", () => {
    navPageMemory.captureScroll("settings", false, env(0, [{ name: "none", top: 40 }, { name: "back", top: 300 }, { top: 99 }]).e);
    const back = env(0, [{ name: "none", top: 0 }, { name: "back", top: 0 }, { name: "other", top: 0 }]);
    expect(navPageMemory.restoreScroll("settings", false, back.e)).toBeNull();
    expect(back.els.map(b => b.scrollTop)).toEqual([40, 300, 0]);
    expect(back.scrolledTo).toEqual([]);
  });

  it("覚え直すと前の位置は捨てる（無くなった枠の位置を残さない）。負の値は0", () => {
    navPageMemory.captureScroll("search", false, env(0, [{ name: "conditions", top: 50 }, { name: "results", top: 80 }]).e);
    navPageMemory.captureScroll("search", true, env(-5, [{ name: "conditions", top: 10 }]).e);
    const back = env(0, [{ name: "conditions", top: 0 }, { name: "results", top: 0 }]);
    expect(navPageMemory.restoreScroll("search", true, back.e)).toBe(0);
    expect(back.els.map(b => b.scrollTop)).toEqual([10, 0]);
  });

  it("clear で全部捨てる", () => {
    navPageMemory.saveSearch(fields());
    navPageMemory.saveSettingsStack([{ page: "root" }, { page: "tabs" }]);
    navPageMemory.captureScroll("settings", true, env(500).e);
    navPageMemory.clear();
    expect(navPageMemory.search()).toBeNull();
    expect(navPageMemory.settingsStack()).toBeNull();
    expect(navPageMemory.documentScrollOf("settings")).toBe(0);
  });
});

describe("navPageMemory.forgetScroll", () => {
  it("その画面の位置だけ捨てる", () => {
    navPageMemory.clear();
    navPageMemory.captureScroll("search", true, env(300, [{ name: "results", top: 20 }]).e);
    navPageMemory.captureScroll("settings", true, env(400).e);
    navPageMemory.forgetScroll("search");
    const back = env(0, [{ name: "results", top: 0 }]);
    expect(navPageMemory.restoreScroll("search", true, back.e)).toBe(0);
    expect(back.els[0].scrollTop).toBe(0);
    expect(navPageMemory.documentScrollOf("settings")).toBe(400);
  });
});
