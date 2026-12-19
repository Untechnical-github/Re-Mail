import { describe, it, expect } from "vitest";
import { sanitizePinnedMessageIds, updatePinnedMessageIds, MAX_PINNED_MESSAGES } from "./messagePins";
import { sanitizeAccountSettings } from "./syncedSettings";

describe("sanitizePinnedMessageIds", () => {
  it("配列でなければ読まない", () => {
    expect(sanitizePinnedMessageIds(undefined)).toBeUndefined();
    expect(sanitizePinnedMessageIds("18c0a")).toBeUndefined();
  });
  it("形の正しい ID だけを重なりなしで残す", () => {
    expect(sanitizePinnedMessageIds(["18c0a1", "18c0a1", 3, "", "a b", "<x>", "x".repeat(65), "y".repeat(64)])).toEqual(["18c0a1", "y".repeat(64)]);
  });
  it("上限ちょうどは全部、超えたら新しい側を残す", () => {
    const ids = Array.from({ length: MAX_PINNED_MESSAGES + 1 }, (_, i) => `m${i}`);
    expect(sanitizePinnedMessageIds(ids.slice(0, MAX_PINNED_MESSAGES))).toHaveLength(MAX_PINNED_MESSAGES);
    const out = sanitizePinnedMessageIds(ids)!;
    expect(out).toHaveLength(MAX_PINNED_MESSAGES);
    expect(out[0]).toBe("m1");
    expect(out.at(-1)).toBe(`m${MAX_PINNED_MESSAGES}`);
  });
});

describe("updatePinnedMessageIds", () => {
  it("付けると末尾に足し、付け直しても重ならない", () => {
    expect(updatePinnedMessageIds(undefined, ["a"], true)).toEqual(["a"]);
    expect(updatePinnedMessageIds(["a", "b"], ["a", "c", "c"], true)).toEqual(["b", "a", "c"]);
  });
  it("外すと消え、無いものを外しても変わらない", () => {
    expect(updatePinnedMessageIds(["a", "b"], ["a", "z"], false)).toEqual(["b"]);
  });
  it("上限を超えたら古いものから外す", () => {
    const full = Array.from({ length: MAX_PINNED_MESSAGES }, (_, i) => `m${i}`);
    const out = updatePinnedMessageIds(full, ["new"], true);
    expect(out).toHaveLength(MAX_PINNED_MESSAGES);
    expect(out[0]).toBe("m1");
    expect(out.at(-1)).toBe("new");
  });
  it("形の正しくない ID は足さない", () => {
    expect(updatePinnedMessageIds([], ["ok", "bad id"], true)).toEqual(["ok"]);
  });
});

describe("アカウント設定のピン留め", () => {
  it("sanitizeAccountSettings が pinnedMessageIds を残す（形の悪いものは捨てる）", () => {
    expect(sanitizeAccountSettings({ pinnedMessageIds: ["a1", 5, "a1"] }).pinnedMessageIds).toEqual(["a1"]);
    expect(sanitizeAccountSettings({ pinnedMessageIds: "a1" }).pinnedMessageIds).toBeUndefined();
  });
  it("空にしたものも空のまま残す（外したことを保存できる）", () => {
    expect(sanitizeAccountSettings({ pinnedMessageIds: [] }).pinnedMessageIds).toEqual([]);
  });
});
