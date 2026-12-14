import { describe, it, expect } from "vitest";
import {
  bubbleCornerClass, messageMenuActions, talkSwipeOwner, EDGE_BACK_ZONE,
  replySwipeOffset, replySwipeEnd, REPLY_TRIGGER, REPLY_MAX, backSwipeOffset, backSwipeEnd,
} from "./talkUi";

describe("bubbleCornerClass", () => {
  it("尻尾の側（自分は右下、相手は左下）だけ小さくする", () => {
    expect(bubbleCornerClass(true)).toContain("rounded-br-md");
    expect(bubbleCornerClass(false)).toContain("rounded-bl-md");
    expect(bubbleCornerClass(true)).toContain("rounded-bubble");
  });
});

describe("messageMenuActions", () => {
  it("未読なら既読にする、既読なら未読にする", () => {
    expect(messageMenuActions({ labelIds: ["INBOX", "UNREAD"] }).read).toBe("read");
    expect(messageMenuActions({ labelIds: ["INBOX"] }).read).toBe("unread");
  });
  it("場所ごとの決まりはアクションバーと同じ（アーカイブ済みはアーカイブ不可、ゴミ箱は削除不可、送信済みは移動不可）", () => {
    expect(messageMenuActions({ labelIds: ["INBOX"] })).toMatchObject({ canArchive: true, canDelete: true, canMove: true });
    expect(messageMenuActions({ labelIds: [] })).toMatchObject({ canArchive: false, canDelete: true, canMove: true });
    expect(messageMenuActions({ labelIds: ["TRASH"] })).toMatchObject({ canArchive: true, canDelete: false, canMove: true });
    expect(messageMenuActions({ labelIds: ["SENT"] })).toMatchObject({ canArchive: true, canDelete: true, canMove: false });
    expect(messageMenuActions({ labelIds: [], isMe: true })).toMatchObject({ canMove: false });
    // ゴミ箱にある送ったメールはゴミ箱として扱う（移動で受信箱へ戻せる）
    expect(messageMenuActions({ labelIds: ["SENT", "TRASH"] })).toMatchObject({ canDelete: false, canMove: true });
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
