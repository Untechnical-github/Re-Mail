import { describe, expect, it } from "vitest";
import { isFindKey, isSelectAllKey, isTextEntryTarget } from "./shortcutKeys";

const k = (o: Partial<{ key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; isComposing: boolean }>) =>
  ({ key: "a", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });

describe("shortcutKeys", () => {
  it("Ctrl/⌘ + A だけが全選択", () => {
    expect(isSelectAllKey(k({ ctrlKey: true }))).toBe(true);
    expect(isSelectAllKey(k({ metaKey: true, key: "A" }))).toBe(true);
    expect(isSelectAllKey(k({}))).toBe(false);
    expect(isSelectAllKey(k({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isSelectAllKey(k({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isSelectAllKey(k({ ctrlKey: true, key: "f" }))).toBe(false);
  });
  it("Ctrl/⌘ + F だけが検索。変換中は扱わない", () => {
    expect(isFindKey(k({ ctrlKey: true, key: "f" }))).toBe(true);
    expect(isFindKey(k({ metaKey: true, key: "F" }))).toBe(true);
    expect(isFindKey(k({ ctrlKey: true, key: "a" }))).toBe(false);
    expect(isFindKey(k({ ctrlKey: true, key: "f", isComposing: true }))).toBe(false);
  });
  it("文字入力欄を見分ける", () => {
    expect(isTextEntryTarget({ tagName: "input" })).toBe(true);
    expect(isTextEntryTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTextEntryTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTextEntryTarget({ tagName: "DIV" })).toBe(false);
    expect(isTextEntryTarget(null)).toBe(false);
  });
});
