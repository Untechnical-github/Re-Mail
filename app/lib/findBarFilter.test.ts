import { describe, it, expect } from "vitest";
import { initialFindBar, matchesFindBarDirection, findBarScopeForJump, FIND_BAR_BOX_CHOICES } from "./findBarFilter";

describe("メッセージ画面の検索の絞り込み", () => {
  it("場所の選択肢に送信済みは無い", () => {
    expect(FIND_BAR_BOX_CHOICES.map(([k]) => k)).toEqual(["inbox", "archive", "spam", "trash"]);
  });
  it("開いた直後：送信済みを出していれば方向＝すべて、出していなければ送ったメールを除く（今までの絞り込みと同じ）。送信済みの場所は常に通す", () => {
    const shown = { inbox: true, archive: false, sent: true, spam: false, trash: false };
    expect(initialFindBar(shown)).toEqual({ boxes: shown, direction: "all" });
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

describe("検索結果から開いたときの検索バーの対象", () => {
  it("タップした側に語があれば、その側だけ", () => {
    expect(findBarScopeForJump("subject", 1, 0, true)).toEqual({ subject: true, body: false });
    expect(findBarScopeForJump("body", 0, 2, true)).toEqual({ subject: false, body: true });
  });
  it("件名に語が無ければ（サーバー側で当たっただけ・返信から開いた）本文も入れる", () => {
    expect(findBarScopeForJump("subject", 0, 1, true)).toEqual({ subject: true, body: true });
  });
  it("本文をまだ取っていない・本文に語が無いときは件名も入れる", () => {
    expect(findBarScopeForJump("body", 1, 0, false)).toEqual({ subject: true, body: true });
    expect(findBarScopeForJump("body", 0, 0, true)).toEqual({ subject: true, body: true });
  });
});
