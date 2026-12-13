import { describe, it, expect } from "vitest";
import { EMPTY_SEARCH_MARKS, hasSearchMarks, emailMatchesMarks, accountsForMarks, marksLabelIds, marksKey, toggleSearchLabel, MAX_SEARCH_LABELS } from "./searchMarks";

const ME = "me@example.com", B = "b@example.com";
const mail = (labelIds: string[], accountId = ME) => ({ labelIds, accountId });

describe("検索の条件（スター付き・重要・ラベル）", () => {
  it("条件が無ければすべて。スター付き・重要はそのラベルがあるものだけ", () => {
    expect(hasSearchMarks(EMPTY_SEARCH_MARKS)).toBe(false);
    expect(emailMatchesMarks(mail([]), EMPTY_SEARCH_MARKS, ME)).toBe(true);
    const m = { ...EMPTY_SEARCH_MARKS, starred: true, important: true };
    expect(hasSearchMarks(m)).toBe(true);
    expect(emailMatchesMarks(mail(["STARRED", "IMPORTANT"]), m, ME)).toBe(true);
    expect(emailMatchesMarks(mail(["STARRED"]), m, ME)).toBe(false);
  });
  it("ラベルはアカウントごと。選んだラベルがすべて付いたもの。ラベルを選んでいないアカウントのメールは出さない", () => {
    let m = toggleSearchLabel(EMPTY_SEARCH_MARKS, ME, "Label_1");
    m = toggleSearchLabel(m, ME, "Label_2");
    expect(emailMatchesMarks(mail(["Label_1", "Label_2"]), m, ME)).toBe(true);
    expect(emailMatchesMarks(mail(["Label_1"]), m, ME)).toBe(false);
    // 同じ ID でもほかのアカウントのメールは出さない
    expect(emailMatchesMarks(mail(["Label_1", "Label_2"], B), m, ME)).toBe(false);
    // アカウントの無いメールは既定のアカウントとして見る
    expect(emailMatchesMarks({ labelIds: ["Label_1", "Label_2"] }, m, ME)).toBe(true);
    expect(accountsForMarks(m, [ME, B])).toEqual([ME]);
    expect(accountsForMarks({ ...EMPTY_SEARCH_MARKS, starred: true }, [ME, B])).toEqual([ME, B]);
  });
  it("Gmail で探すときの labelIds。外すと空に戻る。上限まで", () => {
    let m = { ...toggleSearchLabel(EMPTY_SEARCH_MARKS, ME, "Label_1"), starred: true };
    expect(marksLabelIds(m, ME)).toEqual(["STARRED", "Label_1"]);
    expect(marksLabelIds(m, B)).toEqual(["STARRED"]);
    m = toggleSearchLabel(m, ME, "Label_1");
    expect(m.labels).toEqual({});
    let many = EMPTY_SEARCH_MARKS;
    for (let i = 0; i < MAX_SEARCH_LABELS + 3; i++) many = toggleSearchLabel(many, ME, `Label_${i}`);
    expect(many.labels[ME]).toHaveLength(MAX_SEARCH_LABELS);
  });
  it("同じ条件は同じキー（選んだ順・アドレスの大文字小文字によらない）", () => {
    const a = toggleSearchLabel(toggleSearchLabel(EMPTY_SEARCH_MARKS, ME, "Label_1"), ME, "Label_2");
    const b = toggleSearchLabel(toggleSearchLabel(EMPTY_SEARCH_MARKS, "ME@example.com", "Label_2"), "ME@example.com", "Label_1");
    expect(marksKey(a)).toBe(marksKey(b));
    expect(marksKey(a)).not.toBe(marksKey({ ...a, starred: true }));
  });
});
