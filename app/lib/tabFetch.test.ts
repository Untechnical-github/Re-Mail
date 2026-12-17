import { describe, it, expect } from "vitest";
import { tabFetchPlan, tabFetchKey, TAB_FETCH_PAGE_SIZES, TAB_FETCH_MAX } from "./tabFetch";

describe("tabFetchPlan", () => {
  it("迷惑メール・ゴミ箱・スター・重要・カテゴリは labelIds で取る", () => {
    expect(tabFetchPlan("spam")).toEqual({ labelId: "SPAM", includeSpamTrash: true });
    expect(tabFetchPlan("trash")).toEqual({ labelId: "TRASH", includeSpamTrash: true });
    expect(tabFetchPlan("starred")).toEqual({ labelId: "STARRED" });
    expect(tabFetchPlan("important")).toEqual({ labelId: "IMPORTANT" });
    expect(tabFetchPlan("promotions")).toEqual({ labelId: "CATEGORY_PROMOTIONS" });
    expect(tabFetchPlan("social")).toEqual({ labelId: "CATEGORY_SOCIAL" });
    expect(tabFetchPlan("forums")).toEqual({ labelId: "CATEGORY_FORUMS" });
    expect(tabFetchPlan("updates")).toEqual({ labelId: "CATEGORY_UPDATES" });
    expect(tabFetchPlan("unread")).toEqual({ labelId: "UNREAD" });
  });
  it("添付は has:attachment で取り、印を付ける。アーカイブは除外検索、ラベルタブはそのラベル", () => {
    expect(tabFetchPlan("attachment")).toEqual({ query: "has:attachment", markAttachment: true });
    expect(tabFetchPlan("archive")).toEqual({ query: "-in:inbox -in:sent -in:drafts -in:spam -in:trash" });
    expect(tabFetchPlan("label:x", "Label_3")).toEqual({ labelId: "Label_3" });
  });
  it("追加取得しないタブは null", () => {
    expect(tabFetchPlan("individual")).toBeNull();
    expect(tabFetchPlan("group")).toBeNull();
    expect(tabFetchPlan("otp")).toBeNull();
  });
  it("最初のページが小さく、合計は従来の上限200通", () => {
    expect(TAB_FETCH_PAGE_SIZES[0]).toBeLessThan(TAB_FETCH_PAGE_SIZES[1]);
    expect(TAB_FETCH_MAX).toBe(200);
  });
  it("鍵は計画とアカウントで分かれる", () => {
    expect(tabFetchKey({ labelId: "TRASH" }, "Me@Example.com")).toBe("label:TRASH|me@example.com");
    expect(tabFetchKey({ query: "-in:inbox" }, "me@example.com")).toBe("q:-in:inbox|me@example.com");
  });
});
