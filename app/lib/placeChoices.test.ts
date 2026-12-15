import { describe, it, expect } from "vitest";
import { placeChoices, readSentPlace, sanitizeAdvanced, searchBoxesWithSent, matchesBoxes } from "./advancedConditions";

describe("場所の選択肢から送信済みを外す", () => {
  it("選択肢に送信済みは出ない", () => {
    expect(placeChoices()).toEqual(["inbox", "archive", "spam", "trash"]);
    expect(placeChoices(["inbox"])).not.toContain("sent");
  });
  it("保存済みの値に送信済みが混ざっているときだけ出す（利用者が外せるように）", () => {
    expect(placeChoices(["inbox", "sent"])).toContain("sent");
  });
});

describe("保存済みの場所＝送信済みの読み替え", () => {
  it("送信済みだけ・方向なし → 場所を外して方向＝送信（送ったメールだけ、は変わらない）", () => {
    expect(readSentPlace({ boxes: ["sent"] })).toEqual({ direction: "sent" });
    expect(readSentPlace({ boxes: ["sent"], isUnread: true })).toEqual({ isUnread: true, direction: "sent" });
  });
  it("方向が決まっている・ほかの場所と混ざっているときはそのまま（判定を保つ）", () => {
    const a = { boxes: ["sent" as const], direction: "received" as const };
    expect(readSentPlace(a)).toBe(a);
    const b = { boxes: ["inbox" as const, "sent" as const] };
    expect(readSentPlace(b)).toBe(b);
    const c = { boxes: ["inbox" as const] };
    expect(readSentPlace(c)).toBe(c);
  });
  it("保存したタブ・検索の値を読むとき（sanitize）に読み替える", () => {
    expect(sanitizeAdvanced({ conditionSets: [{ boxes: ["sent"], isUnread: true }] }).conditionSets).toEqual([{ isUnread: true, direction: "sent" }]);
    // セット自身の場所が、外の場所を上書きしてから読み替える
    expect(sanitizeAdvanced({ boxes: ["inbox"], conditionSets: [{ boxes: ["sent"] }] }).conditionSets).toEqual([{ direction: "sent" }]);
    expect(sanitizeAdvanced({ conditionSets: [{ boxes: ["sent"] }, { boxes: ["inbox", "sent"] }] }).conditionSets).toEqual([{ direction: "sent" }, { boxes: ["inbox", "sent"] }]);
    // 以前の形（条件セットの外の boxes）も同じ
    expect(sanitizeAdvanced({ boxes: ["sent"], conditionSets: [] }).conditionSets).toEqual([{ direction: "sent" }]);
  });
  it("場所を指定しないとき（空）は全場所が対象のまま", () => {
    for (const k of ["inbox", "archive", "sent", "spam", "trash"] as const) expect(matchesBoxes(k, [])).toBe(true);
    expect(matchesBoxes("sent", ["inbox"])).toBe(false);
  });
});

describe("検索の場所の初期値（送信済みは選択肢に無いが、一覧に出していれば探す）", () => {
  const shown = ["inbox", "archive"] as const;
  it("初期値のまま・送信済みを一覧に出している → 送信済みも対象", () => {
    expect(searchBoxesWithSent(shown, shown, true)).toEqual(["inbox", "archive", "sent"]);
  });
  it("送信済みを一覧に出していない・選び直した・空（すべて）なら、そのまま", () => {
    expect(searchBoxesWithSent(shown, shown, false)).toEqual(["inbox", "archive"]);
    expect(searchBoxesWithSent(["inbox"], shown, true)).toEqual(["inbox"]);
    expect(searchBoxesWithSent([], [], true)).toEqual([]);
  });
});
