import { describe, expect, it } from "vitest";
import { isListedLabel, labelTabDisplayName, labelTabsOf, labelTabValue, parseLabelTab } from "./labelTabs";

const labels = {
  "a@example.com": { labels: [
    { id: "Label_2", name: "仕事", type: "user" as const },
    { id: "Label_1", name: "家族", type: "user" as const },
    { id: "INBOX", name: "受信箱", type: "system" as const },
  ] },
  "b@example.com": { labels: [{ id: "Label_9", name: "仕事", type: "user" as const }] },
};

describe("labelTabs", () => {
  it("アカウント順・名前順にユーザーラベルだけをタブにする", () => {
    const tabs = labelTabsOf(labels, ["a@example.com", "b@example.com"]);
    expect(tabs.map(t => `${t.account}/${t.name}`)).toEqual(["a@example.com/家族", "a@example.com/仕事", "b@example.com/仕事"]);
    expect(parseLabelTab(tabs[0].value)).toEqual({ account: "a@example.com", labelId: "Label_1" });
    expect(labelTabValue("A@example.com", "Label_1")).toBe(tabs[0].value);
  });
  it("同名ラベルだけアカウントを添える", () => {
    const tabs = labelTabsOf(labels, ["a@example.com", "b@example.com"]);
    expect(labelTabDisplayName(tabs[0], tabs)).toBe("家族");
    expect(labelTabDisplayName(tabs[1], tabs)).toBe("仕事（a@example.com）");
  });
  it("対象メールはアカウントとラベルが合い、ゴミ箱・迷惑メールでないもの", () => {
    const tab = { account: "a@example.com", labelId: "Label_1" };
    expect(isListedLabel({ id: "m1", accountId: "a@example.com", labelIds: ["Label_1"] }, tab, "a@example.com")).toBe(true);
    expect(isListedLabel({ id: "m1", accountId: "b@example.com", labelIds: ["Label_1"] }, tab, "a@example.com")).toBe(false);
    expect(isListedLabel({ id: "m1", labelIds: ["Label_1", "TRASH"] }, tab, "a@example.com")).toBe(false);
    expect(isListedLabel({ id: "fake-1", labelIds: ["Label_1"] }, tab, "a@example.com")).toBe(false);
  });
});
