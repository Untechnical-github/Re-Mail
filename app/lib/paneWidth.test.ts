import { describe, expect, it } from "vitest";
import { clampPaneWidth, PANE_WIDTH_DEFAULT, PANE_WIDTH_KEYS, PANE_WIDTH_MAX, PANE_WIDTH_MIN, paneMaxForViewport, parsePaneWidth } from "./paneWidth";

describe("画面の横幅（端末固有）", () => {
  it("最小・最大で止まる（境界値）", () => {
    expect(clampPaneWidth(PANE_WIDTH_MIN - 1)).toBe(PANE_WIDTH_MIN);
    expect(clampPaneWidth(PANE_WIDTH_MIN)).toBe(PANE_WIDTH_MIN);
    expect(clampPaneWidth(PANE_WIDTH_MAX)).toBe(PANE_WIDTH_MAX);
    expect(clampPaneWidth(PANE_WIDTH_MAX + 1)).toBe(PANE_WIDTH_MAX);
  });
  it("ウィンドウが狭いときは上限を下げるが、最小は割らない", () => {
    expect(clampPaneWidth(600, 500)).toBe(500);
    expect(clampPaneWidth(600, 100)).toBe(PANE_WIDTH_MIN);
    expect(paneMaxForViewport(1280)).toBe(700);
  });
  it("保存が無い・壊れた値は既定、範囲外は範囲に収める", () => {
    expect(parsePaneWidth(null)).toBe(PANE_WIDTH_DEFAULT);
    expect(parsePaneWidth("")).toBe(PANE_WIDTH_DEFAULT);
    expect(parsePaneWidth("abc")).toBe(PANE_WIDTH_DEFAULT);
    expect(parsePaneWidth("Infinity")).toBe(PANE_WIDTH_DEFAULT);
    expect(parsePaneWidth("450")).toBe(450);
    expect(parsePaneWidth("5000")).toBe(PANE_WIDTH_MAX);
    expect(parsePaneWidth("-3")).toBe(PANE_WIDTH_MIN);
  });
  it("ホーム・検索・設定のヘッダーの無い画面の幅は1つを共通で使い、ホームの保存値を引き継ぐ（2026-12-23）", () => {
    expect(Object.keys(PANE_WIDTH_KEYS).sort()).toEqual(["list", "searchResults"]);
    expect(PANE_WIDTH_KEYS.list).toBe("remail_pane_width_home");
    expect(PANE_WIDTH_KEYS.searchResults).not.toBe(PANE_WIDTH_KEYS.list);
  });
});
