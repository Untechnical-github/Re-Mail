import { describe, expect, it } from "vitest";
import { filterMatchesSearch, isEmptyFilterSearch, type FilterSearchCriteria } from "./filterSearch";
import type { GmailFilter } from "./gmailFilters";

const empty: FilterSearchCriteria = { rules: [], ownAddresses: [], actions: {} };
const f = (criteria: GmailFilter["criteria"], action: GmailFilter["action"] = {}): GmailFilter => ({ id: "1", criteria, action });

describe("filterMatchesSearch", () => {
  it("未指定だけなら当てはまる", () => {
    expect(isEmptyFilterSearch(empty)).toBe(true);
    expect(filterMatchesSearch(f({ query: 'from:("a@example.com")' }), empty)).toBe(true);
  });

  it("キーワードは対象の条件に語があるかで判定する", () => {
    const filter = f({ query: 'from:("amazon@example.com") subject:("注文") "receipt"' });
    const rule = (field: "from" | "subject" | "body", keyword: string, mode: "contains" | "not_contains" = "contains") =>
      filterMatchesSearch(filter, { ...empty, rules: [{ field, mode, keyword }] });
    expect(rule("from", "AMAZON")).toBe(true);
    expect(rule("from", "注文")).toBe(false);
    expect(rule("subject", "注文")).toBe(true);
    expect(rule("body", "receipt")).toBe(true);
    expect(rule("body", "amazon")).toBe(false);
    expect(rule("subject", "請求", "not_contains")).toBe(true);
    expect(rule("subject", "注文", "not_contains")).toBe(false);
  });

  it("Gmail の形式の欄（from・to・subject・negatedQuery）も対象になる", () => {
    const filter = f({ from: "shop@example.com", to: "me+alias@example.com", subject: "発送", negatedQuery: "広告" });
    expect(filterMatchesSearch(filter, { ...empty, rules: [{ field: "from", mode: "contains", keyword: "shop" }] })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, rules: [{ field: "to", mode: "contains", keyword: "+alias" }] })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, rules: [{ field: "body", mode: "contains", keyword: "広告" }] })).toBe(true);
  });

  it("複数のキーワードはすべて満たすものだけ", () => {
    const filter = f({ query: 'from:("a@example.com") subject:("注文")' });
    const both = { ...empty, rules: [
      { field: "from" as const, mode: "contains" as const, keyword: "a@example.com" },
      { field: "subject" as const, mode: "contains" as const, keyword: "請求" },
    ] };
    expect(filterMatchesSearch(filter, both)).toBe(false);
  });

  it("アドレスは deliveredto に含まれるか", () => {
    const filter = f({ query: 'from:("a@example.com") deliveredto:(me+alias@example.com OR me@example.com)' });
    expect(filterMatchesSearch(filter, { ...empty, ownAddresses: ["me+alias@example.com"] })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, ownAddresses: ["other@example.com"] })).toBe(false);
    expect(filterMatchesSearch(f({ query: 'from:("a@example.com")' }), { ...empty, ownAddresses: ["me@example.com"] })).toBe(false);
  });

  it("添付・未読既読・サイズ・チャット除外は項目の一致", () => {
    const filter = f({ query: "has:attachment is:unread", size: 5 * 1024 * 1024, sizeComparison: "larger", excludeChats: true });
    expect(filterMatchesSearch(filter, { ...empty, hasAttachment: true })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, hasAttachment: false })).toBe(false);
    expect(filterMatchesSearch(filter, { ...empty, isUnread: true })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, size: { comparison: "larger", bytes: 5 * 1024 * 1024 } })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, size: { comparison: "smaller", bytes: 5 * 1024 * 1024 } })).toBe(false);
    expect(filterMatchesSearch(filter, { ...empty, excludeChats: true })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, excludeChats: false })).toBe(false);
    // 式の中の larger: も読む
    expect(filterMatchesSearch(f({ query: "larger:10M" }), { ...empty, size: { comparison: "larger", bytes: 10 * 1024 * 1024 } })).toBe(true);
    // 明示していないフィルターは、あり・なしのどちらにも当てはまらない
    expect(filterMatchesSearch(f({ query: '"x"' }), { ...empty, hasAttachment: false })).toBe(false);
    expect(filterMatchesSearch(f({ query: "-has:attachment -is:unread" }), { ...empty, hasAttachment: false, isUnread: false })).toBe(true);
  });

  it("アクションは選んだものをすべて含むフィルター（転送付き・表せない実行でも判定する）", () => {
    const filter = f({ query: '"x"' }, { addLabelIds: ["STARRED", "Label_12", "CATEGORY_UPDATES"], removeLabelIds: ["INBOX", "SPAM"], forward: "fwd@example.com" });
    expect(filterMatchesSearch(filter, { ...empty, actions: { archive: true, star: true } })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, actions: { label: "Label_12" } })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, actions: { label: "Label_99" } })).toBe(false);
    expect(filterMatchesSearch(filter, { ...empty, actions: { neverSpam: true, category: "CATEGORY_UPDATES" } })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, actions: { trash: true } })).toBe(false);
    expect(filterMatchesSearch(filter, { ...empty, actions: { important: "never" } })).toBe(false);
  });

  it("アーカイブと削除が両方入ったフィルターは両方で当てはまる", () => {
    const filter = f({ query: '"x"' }, { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] });
    expect(filterMatchesSearch(filter, { ...empty, actions: { archive: true, trash: true } })).toBe(true);
  });

  it("Gmail の形式の指定は欄の文字列に含まれるか", () => {
    const filter = f({ from: "shop@example.com", query: "label:買い物 OR has:attachment", negatedQuery: "広告" });
    expect(filterMatchesSearch(filter, { ...empty, raw: { from: "shop" } })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, raw: { query: "label:買い物" } })).toBe(true);
    expect(filterMatchesSearch(filter, { ...empty, raw: { negatedQuery: "請求" } })).toBe(false);
  });
});
