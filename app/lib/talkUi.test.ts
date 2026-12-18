import { describe, it, expect } from "vitest";
import {
  bubbleCornerClass, talkSwipeOwner, EDGE_BACK_ZONE,
  replySwipeOffset, replySwipeEnd, REPLY_TRIGGER, REPLY_MAX, backSwipeOffset, backSwipeEnd, mailExcerpt, EXCERPT_MAX,
} from "./talkUi";

describe("bubbleCornerClass", () => {
  it("尻尾の側（自分は右下、相手は左下）だけ小さくする", () => {
    expect(bubbleCornerClass(true)).toContain("rounded-br-md");
    expect(bubbleCornerClass(false)).toContain("rounded-bl-md");
    expect(bubbleCornerClass(true)).toContain("rounded-bubble");
  });
});

describe("talkSwipeOwner", () => {
  const base = { startX: 100, dx: 20, onBubble: true, edgeBack: true, replySwipe: true };
  it("左端（境目の手前まで）からの右スワイプは一覧へ戻る", () => {
    expect(talkSwipeOwner({ ...base, startX: 0 })).toBe("back");
    expect(talkSwipeOwner({ ...base, startX: EDGE_BACK_ZONE - 1 })).toBe("back");
    expect(talkSwipeOwner({ ...base, startX: EDGE_BACK_ZONE })).toBe("reply");
  });
  it("端で戻れないとき（PC など）は返信にもしない", () => {
    expect(talkSwipeOwner({ ...base, startX: 5, edgeBack: false })).toBeNull();
  });
  it("内側は吹き出しの上で、返信が使えるときだけ", () => {
    expect(talkSwipeOwner(base)).toBe("reply");
    expect(talkSwipeOwner({ ...base, onBubble: false })).toBeNull();
    expect(talkSwipeOwner({ ...base, replySwipe: false })).toBeNull();
  });
  it("左向き・動いていない・壊れた値は受けない", () => {
    expect(talkSwipeOwner({ ...base, dx: -20 })).toBeNull();
    expect(talkSwipeOwner({ ...base, dx: 0 })).toBeNull();
    expect(talkSwipeOwner({ ...base, dx: NaN })).toBeNull();
    expect(talkSwipeOwner({ ...base, startX: NaN })).toBeNull();
  });
});

describe("replySwipeOffset / replySwipeEnd", () => {
  it("境目までは指どおり、超えたら抵抗をつけて上限で止める。左へは動かさない", () => {
    expect(replySwipeOffset(-30)).toBe(0);
    expect(replySwipeOffset(0)).toBe(0);
    expect(replySwipeOffset(REPLY_TRIGGER)).toBe(REPLY_TRIGGER);
    expect(replySwipeOffset(REPLY_TRIGGER + 10)).toBeCloseTo(REPLY_TRIGGER + 3);
    expect(replySwipeOffset(10000)).toBe(REPLY_MAX);
    expect(replySwipeOffset(Infinity)).toBe(0);
  });
  it("境目に届いたら返信、届かなければ戻す", () => {
    expect(replySwipeEnd(REPLY_TRIGGER)).toBe("reply");
    expect(replySwipeEnd(REPLY_TRIGGER - 0.5)).toBe("cancel");
    expect(replySwipeEnd(0)).toBe("cancel");
    expect(replySwipeEnd(NaN)).toBe("cancel");
  });
});

describe("backSwipeOffset / backSwipeEnd", () => {
  it("ずれは0〜幅", () => {
    expect(backSwipeOffset(-10, 400)).toBe(0);
    expect(backSwipeOffset(120, 400)).toBe(120);
    expect(backSwipeOffset(999, 400)).toBe(400);
    expect(backSwipeOffset(50, 0)).toBe(0);
  });
  it("幅の35％を超えるか速く払えば戻る", () => {
    expect(backSwipeEnd(141, 400, 0)).toBe("back");
    expect(backSwipeEnd(140, 400, 0)).toBe("cancel");
    expect(backSwipeEnd(41, 400, 0.6)).toBe("back");
    expect(backSwipeEnd(40, 400, 0.6)).toBe("cancel");
  });
  it("戻す向きに払ったとき・壊れた値は戻らない", () => {
    expect(backSwipeEnd(300, 400, -0.5)).toBe("cancel");
    expect(backSwipeEnd(NaN, 400, 0)).toBe("cancel");
    expect(backSwipeEnd(200, 0, 0)).toBe("cancel");
    expect(backSwipeEnd(300, 400, NaN)).toBe("back");
  });
});

describe("mailExcerpt（本文を表示しないときの吹き出し）", () => {
  const id = (t: string) => t;
  it("snippet があれば snippet を整えたものを使い、本文は使わない", () => {
    expect(mailExcerpt({ snippet: "抜粋", body: "全文の本文" }, t => `[${t}]`)).toBe("[抜粋]…");
  });
  it("snippet が無ければ本文の冒頭", () => {
    expect(mailExcerpt({ body: "送った本文" }, id)).toBe("送った本文…");
    expect(mailExcerpt({}, id)).toBe("");
    expect(mailExcerpt({ snippet: "続く…" }, id)).toBe("続く…");
  });
  it("上限ちょうどはそのまま、超えたら切って … を付ける", () => {
    expect(mailExcerpt({ snippet: "a".repeat(EXCERPT_MAX) }, id)).toBe("a".repeat(EXCERPT_MAX) + "…");
    expect(mailExcerpt({ snippet: "a".repeat(EXCERPT_MAX + 1) }, id)).toBe("a".repeat(EXCERPT_MAX) + "…");
  });
});
