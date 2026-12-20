import { describe, it, expect } from "vitest";
import { initialFindBar, matchesFindBarDirection, FIND_BAR_BOX_CHOICES, sameFindBarConditions, canRunFindBar, findBarTargetsOf, findBarBoxesOf, findBarPickLabel, FIND_BAR_TARGET_LABELS, type FindBarConditions } from "./findBarFilter";

describe("メッセージ画面の検索の絞り込み", () => {
  it("場所の選択肢に送信済みは無い", () => {
    expect(FIND_BAR_BOX_CHOICES.map(([k]) => k)).toEqual(["inbox", "archive", "spam", "trash"]);
  });
  it("開いた直後：送信済みを出していれば方向＝すべて、出していなければ送ったメールを除く（今までの絞り込みと同じ）。送信済みの場所は常に通す", () => {
    const shown = { inbox: true, archive: false, sent: true, spam: false, trash: false };
    expect(initialFindBar(shown)).toEqual({ boxes: shown, direction: "all" });
    // アーカイブ・迷惑・ゴミ箱は、一覧で「普通に表示」でも既定では外す
    const all = initialFindBar({ inbox: true, archive: true, sent: true, spam: true, trash: true });
    expect(all.boxes).toEqual({ inbox: true, archive: false, sent: true, spam: false, trash: false });
    const noSent = initialFindBar({ ...shown, sent: false });
    expect(noSent.direction).toBe("received");
    expect(noSent.boxes.sent).toBe(true);
    expect(noSent.boxes.inbox).toBe(true);
    expect(noSent.boxes.archive).toBe(false);
  });
  it("方向：すべては両方、送信は自分が送ったものだけ、受信はそれ以外", () => {
    expect([true, false].map(o => matchesFindBarDirection("all", o))).toEqual([true, true]);
    expect([true, false].map(o => matchesFindBarDirection("sent", o))).toEqual([true, false]);
    expect([true, false].map(o => matchesFindBarDirection("received", o))).toEqual([false, true]);
  });
});

describe("メッセージ画面の検索の条件（「検索」で当てる）", () => {
  const base: FindBarConditions = { keyword: "見積", subject: true, body: true, boxes: { inbox: true, archive: false, sent: true, spam: false, trash: false }, direction: "all" };
  it("同じ条件か：キーワード・対象・場所・方向のどれかが違えば別", () => {
    expect(sameFindBarConditions(base, { ...base, boxes: { ...base.boxes } })).toBe(true);
    expect(sameFindBarConditions(base, { ...base, keyword: "見積 " })).toBe(false);
    expect(sameFindBarConditions(base, { ...base, body: false })).toBe(false);
    expect(sameFindBarConditions(base, { ...base, direction: "sent" })).toBe(false);
    expect(sameFindBarConditions(base, { ...base, boxes: { ...base.boxes, trash: true } })).toBe(false);
  });
  it("検索できるのはキーワードがあり、件名か本文を選んでいるときだけ", () => {
    expect(canRunFindBar(base)).toBe(true);
    expect(canRunFindBar({ ...base, keyword: "  " })).toBe(false);
    expect(canRunFindBar({ ...base, subject: false, body: false })).toBe(false);
    expect(canRunFindBar({ ...base, subject: false })).toBe(true);
  });
  it("∨の中のチェック：対象は件名・本文だけ（宛先名・アドレスは無い）、場所に送信済みは出さない", () => {
    expect(Object.keys(FIND_BAR_TARGET_LABELS)).toEqual(["subject", "body"]);
    expect(findBarTargetsOf({ ...base, subject: false })).toEqual(["body"]);
    expect(findBarBoxesOf(base)).toEqual(["inbox"]);
    expect(findBarBoxesOf({ ...base, boxes: { inbox: true, archive: true, sent: true, spam: true, trash: true } })).toEqual(["inbox", "archive", "spam", "trash"]);
  });
  it("∨の表示：全部なら「すべて」、一部は「・」でつなぐ、空なら「なし」", () => {
    const all = ["a", "b", "c"];
    expect(findBarPickLabel(all, all, x => x.toUpperCase())).toBe("すべて");
    expect(findBarPickLabel(["a", "c"], all, x => x.toUpperCase())).toBe("A・C");
    expect(findBarPickLabel([], all, x => x)).toBe("なし");
  });
});
