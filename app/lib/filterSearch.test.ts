import { describe, expect, it } from "vitest";
import { filterMatchesKeyword } from "./filterSearch";
import type { GmailFilter } from "./gmailFilters";

const f = (criteria: GmailFilter["criteria"], action: GmailFilter["action"] = {}): GmailFilter => ({ id: "1", criteria, action });
const labelName = (id: string) => (id === "Label_12" ? "買い物" : undefined);

describe("filterMatchesKeyword", () => {
  it("空入力では全件", () => {
    expect(filterMatchesKeyword(f({ query: '"x"' }), "")).toBe(true);
    expect(filterMatchesKeyword(f({ query: '"x"' }), "  ")).toBe(true);
  });

  it("条件の値（差出人・件名・本文・受け取ったアドレス）で探せる", () => {
    const filter = f({ query: 'from:("amazon@example.com") subject:("注文") "receipt" deliveredto:(me+alias@example.com)' });
    expect(filterMatchesKeyword(filter, "AMAZON")).toBe(true);
    expect(filterMatchesKeyword(filter, "注文")).toBe(true);
    expect(filterMatchesKeyword(filter, "receipt")).toBe(true);
    expect(filterMatchesKeyword(filter, "me+alias")).toBe(true);
    expect(filterMatchesKeyword(filter, "請求")).toBe(false);
  });

  it("条件の名前（添付・未読・サイズ・チャットを除外）で探せる", () => {
    const filter = f({ query: "has:attachment is:unread", size: 5 * 1024 * 1024, sizeComparison: "larger", excludeChats: true });
    expect(filterMatchesKeyword(filter, "添付")).toBe(true);
    expect(filterMatchesKeyword(filter, "未読")).toBe(true);
    expect(filterMatchesKeyword(filter, "サイズ")).toBe(true);
    expect(filterMatchesKeyword(filter, "チャット")).toBe(true);
    expect(filterMatchesKeyword(f({ query: '"x"' }), "添付")).toBe(false);
  });

  it("アクションの名前（削除・アーカイブ・ラベル・カテゴリ等）で探せる", () => {
    const trash = f({ query: '"x"' }, { addLabelIds: ["TRASH"] });
    expect(filterMatchesKeyword(trash, "削除")).toBe(true);
    expect(filterMatchesKeyword(trash, "アーカイブ")).toBe(false);
    const labelled = f({ query: '"x"' }, { addLabelIds: ["Label_12", "CATEGORY_UPDATES", "STARRED"], removeLabelIds: ["INBOX", "SPAM"] });
    expect(filterMatchesKeyword(labelled, "ラベル", labelName)).toBe(true);
    expect(filterMatchesKeyword(labelled, "買い物", labelName)).toBe(true);
    expect(filterMatchesKeyword(labelled, "カテゴリ")).toBe(true);
    expect(filterMatchesKeyword(labelled, "新着")).toBe(true);
    expect(filterMatchesKeyword(labelled, "スター")).toBe(true);
    expect(filterMatchesKeyword(labelled, "迷惑メール")).toBe(true);
    expect(filterMatchesKeyword(labelled, "アーカイブ")).toBe(true);
  });

  it("Gmail の形式の検索式そのものでも探せる", () => {
    const filter = f({ from: "shop@example.com", query: "label:買い物 OR has:attachment", negatedQuery: "広告" });
    expect(filterMatchesKeyword(filter, "label:買い物")).toBe(true);
    expect(filterMatchesKeyword(filter, "広告")).toBe(true);
    expect(filterMatchesKeyword(filter, "shop")).toBe(true);
  });

  it("空白区切りの複数の語はすべて含むものだけ", () => {
    const filter = f({ query: 'from:("a@example.com") has:attachment' }, { addLabelIds: ["TRASH"] });
    expect(filterMatchesKeyword(filter, "添付 削除")).toBe(true);
    expect(filterMatchesKeyword(filter, "添付 アーカイブ")).toBe(false);
  });
});
