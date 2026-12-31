import { describe, it, expect } from "vitest";
import {
  bubbleCornerClass, talkSwipeOwner, talkSwipeOwnerFor, msgSwipeAct, msgSwipeOffset, msgSwipeEnd, EDGE_BACK_ZONE,
  adjacentRoom, chatMoveOffset, chatMoveEnd, replySwipeOffset, REPLY_TRIGGER, REPLY_MAX, backSwipeOffset, backSwipeEnd, mailExcerpt, EXCERPT_MAX,
} from "./talkUi";

describe("bubbleCornerClass", () => {
  it("尻尾の側（自分は右下、相手は左下）だけ小さくする", () => {
    expect(bubbleCornerClass(true)).toContain("rounded-br-md");
    expect(bubbleCornerClass(false)).toContain("rounded-bl-md");
    expect(bubbleCornerClass(true)).toContain("rounded-bubble");
  });
});

describe("talkSwipeOwner（チャットを移動）", () => {
  const base = { startX: 100, dx: 20, edgeBack: true, chatMove: true };
  it("左端（境目の手前まで）からの右スワイプは一覧へ戻る", () => {
    expect(talkSwipeOwner({ ...base, startX: 0 })).toBe("back");
    expect(talkSwipeOwner({ ...base, startX: EDGE_BACK_ZONE - 1 })).toBe("back");
    expect(talkSwipeOwner({ ...base, startX: EDGE_BACK_ZONE })).toBe("chat");
  });
  it("左端からでも左へ動かしたとき・端で戻れないとき（PC など）はチャットの移動", () => {
    expect(talkSwipeOwner({ ...base, startX: 5, dx: -20 })).toBe("chat");
    expect(talkSwipeOwner({ ...base, startX: 5, edgeBack: false })).toBe("chat");
  });
  it("内側は右・左どちらもチャットの移動（使えないときは受けない）", () => {
    expect(talkSwipeOwner(base)).toBe("chat");
    expect(talkSwipeOwner({ ...base, dx: -20 })).toBe("chat");
    expect(talkSwipeOwner({ ...base, chatMove: false })).toBeNull();
    expect(talkSwipeOwner({ ...base, startX: 0, chatMove: false })).toBe("back");
    expect(talkSwipeOwner({ ...base, startX: 0, edgeBack: false, chatMove: false })).toBeNull();
  });
  it("動いていない・壊れた値は受けない", () => {
    expect(talkSwipeOwner({ ...base, dx: 0 })).toBeNull();
    expect(talkSwipeOwner({ ...base, dx: NaN })).toBeNull();
    expect(talkSwipeOwner({ ...base, startX: NaN })).toBeNull();
  });
});

describe("adjacentRoom / chatMoveOffset / chatMoveEnd（前後のチャットへ）", () => {
  const list = ["a", "b", "c"];
  it("一覧の前後。端・一覧に無い・開いていないときは無し", () => {
    expect(adjacentRoom(list, "b", "next")).toBe("c");
    expect(adjacentRoom(list, "b", "prev")).toBe("a");
    expect(adjacentRoom(list, "a", "prev")).toBeNull();
    expect(adjacentRoom(list, "c", "next")).toBeNull();
    expect(adjacentRoom(list, "x", "next")).toBeNull();
    expect(adjacentRoom(list, null, "next")).toBeNull();
    expect(adjacentRoom([], "a", "prev")).toBeNull();
  });
  it("移る先がある向きは指どおり（幅まで）、無い向きは抵抗をつけて少しだけ", () => {
    expect(chatMoveOffset(50, 400, true, true)).toBe(50);
    expect(chatMoveOffset(-50, 400, true, true)).toBe(-50);
    expect(chatMoveOffset(1000, 400, true, true)).toBe(400);
    expect(chatMoveOffset(-1000, 400, true, true)).toBe(-400);
    expect(chatMoveOffset(1000, 400, false, true)).toBeCloseTo(REPLY_TRIGGER * 0.15);
    expect(chatMoveOffset(-1000, 400, true, false)).toBeCloseTo(-REPLY_TRIGGER * 0.15);
    expect(chatMoveOffset(0, 400, true, true)).toBe(0);
    expect(chatMoveOffset(NaN, 400, true, true)).toBe(0);
    expect(chatMoveOffset(50, 0, true, true)).toBe(0);
  });
  it("幅の35％を超えたか速く払ったら移る。右へ＝前、左へ＝次", () => {
    expect(chatMoveEnd(141, 400, 0, true, true)).toBe("prev");
    expect(chatMoveEnd(140, 400, 0, true, true)).toBeNull();
    expect(chatMoveEnd(-141, 400, 0, true, true)).toBe("next");
    expect(chatMoveEnd(-140, 400, 0, true, true)).toBeNull();
    expect(chatMoveEnd(41, 400, 0.6, true, true)).toBe("prev");
    expect(chatMoveEnd(-41, 400, -0.6, true, true)).toBe("next");
    expect(chatMoveEnd(40, 400, 0.6, true, true)).toBeNull();
  });
  it("戻す向きに速く払ったとき・移る先が無いとき・壊れた値は移らない", () => {
    expect(chatMoveEnd(300, 400, -0.5, true, true)).toBeNull();
    expect(chatMoveEnd(-300, 400, 0.5, true, true)).toBeNull();
    expect(chatMoveEnd(300, 400, 0, false, true)).toBeNull();
    expect(chatMoveEnd(-300, 400, 0, true, false)).toBeNull();
    expect(chatMoveEnd(0, 400, 1, true, true)).toBeNull();
    expect(chatMoveEnd(NaN, 400, 0, true, true)).toBeNull();
    expect(chatMoveEnd(300, 0, 0, true, true)).toBeNull();
    expect(chatMoveEnd(300, 400, NaN, true, true)).toBe("prev");
  });
});

describe("replySwipeOffset", () => {
  it("境目までは指どおり、超えたら抵抗をつけて上限で止める。左へは動かさない", () => {
    expect(replySwipeOffset(-30)).toBe(0);
    expect(replySwipeOffset(0)).toBe(0);
    expect(replySwipeOffset(REPLY_TRIGGER)).toBe(REPLY_TRIGGER);
    expect(replySwipeOffset(REPLY_TRIGGER + 10)).toBeCloseTo(REPLY_TRIGGER + 3);
    expect(replySwipeOffset(10000)).toBe(REPLY_MAX);
    expect(replySwipeOffset(Infinity)).toBe(0);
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
    expect(mailExcerpt({ snippet: "抜粋", body: "全文の本文" }, t => `[${t}]`)).toBe("[抜粋]");
  });
  it("snippet が無ければ本文の冒頭", () => {
    expect(mailExcerpt({ body: "送った本文" }, id)).toBe("送った本文");
    expect(mailExcerpt({}, id)).toBe("");
    expect(mailExcerpt({ snippet: "続く…" }, id)).toBe("続く");
  });
  it("上限ちょうどはそのまま、超えたら切る。末尾の … は付けず、あっても消す", () => {
    expect(mailExcerpt({ snippet: "a".repeat(EXCERPT_MAX) }, id)).toBe("a".repeat(EXCERPT_MAX));
    expect(mailExcerpt({ snippet: "a".repeat(EXCERPT_MAX + 1) }, id)).toBe("a".repeat(EXCERPT_MAX));
    expect(mailExcerpt({ snippet: "a".repeat(EXCERPT_MAX - 1) + "……" }, id)).toBe("a".repeat(EXCERPT_MAX - 1));
  });
});

describe("talkSwipeOwnerFor（設定のメッセージの「ジェスチャー」）", () => {
  const base = { startX: 100, dx: 20, onBubble: true, edgeBack: true, replySwipe: true, chatMove: true };
  it("チャットを移動（未設定も同じ）は左端から一覧へ戻り、ほかは右・左とも前後のチャットへ。吹き出しの右スワイプでも返信にしない", () => {
    for (const mode of [undefined, "chat"] as const) {
      expect(talkSwipeOwnerFor(mode, { ...base, startX: 0 })).toBe("back");
      expect(talkSwipeOwnerFor(mode, base)).toBe("chat");
      expect(talkSwipeOwnerFor(mode, { ...base, dx: -20 })).toBe("chat");
      expect(talkSwipeOwnerFor(mode, { ...base, onBubble: false })).toBe("chat");
      expect(talkSwipeOwnerFor(mode, { ...base, chatMove: false })).toBeNull();
    }
  });
  it("メッセージを操作は、吹き出しの上なら右・左どちらも受け、左端からでも一覧へは戻らない", () => {
    expect(talkSwipeOwnerFor("message", base)).toBe("msg");
    expect(talkSwipeOwnerFor("message", { ...base, dx: -20 })).toBe("msg");
    expect(talkSwipeOwnerFor("message", { ...base, startX: 0 })).toBe("msg");
    expect(talkSwipeOwnerFor("message", { ...base, startX: 0, onBubble: false })).toBeNull();
    expect(talkSwipeOwnerFor("message", { ...base, replySwipe: false })).toBeNull();
    expect(talkSwipeOwnerFor("message", { ...base, dx: 0 })).toBeNull();
    expect(talkSwipeOwnerFor("message", { ...base, dx: NaN })).toBeNull();
  });
  it("何もしないは受けない", () => {
    expect(talkSwipeOwnerFor("none", base)).toBeNull();
    expect(talkSwipeOwnerFor("none", { ...base, startX: 0 })).toBeNull();
    expect(talkSwipeOwnerFor("none", { ...base, dx: -20 })).toBeNull();
    expect(talkSwipeOwnerFor("none", { ...base, onBubble: false })).toBeNull();
  });
});

describe("msgSwipeAct", () => {
  const base = { id: "m1", labelIds: ["INBOX"], activeChatTab: "individual", readSyncOn: true };
  it("返信・転送はそのまま（仮のメールでも）", () => {
    expect(msgSwipeAct("none", base)).toBeNull();
    expect(msgSwipeAct("reply", base)).toBe("reply");
    expect(msgSwipeAct("forward", { ...base, id: "fake-1" })).toBe("forward");
  });
  it("既読は同期しているときだけ。既読なら未読にする", () => {
    expect(msgSwipeAct("read", { ...base, labelIds: ["INBOX", "UNREAD"] })).toBe("read");
    expect(msgSwipeAct("read", base)).toBe("unread");
    expect(msgSwipeAct("read", { ...base, readSyncOn: false })).toBeNull();
  });
  it("スター・重要は付いていれば外す", () => {
    expect(msgSwipeAct("star", base)).toBe("star");
    expect(msgSwipeAct("star", { ...base, labelIds: ["STARRED"] })).toBe("unstar");
    expect(msgSwipeAct("important", base)).toBe("important");
    expect(msgSwipeAct("important", { ...base, labelIds: ["IMPORTANT"] })).toBe("unimportant");
    expect(msgSwipeAct("star", { ...base, labelIds: undefined })).toBe("star");
  });
  it("アーカイブタブでは解除、ゴミ箱タブでは削除できない。ラベル・移動はそのまま", () => {
    expect(msgSwipeAct("archive", base)).toBe("archive");
    expect(msgSwipeAct("archive", { ...base, activeChatTab: "archive" })).toBe("unarchive");
    expect(msgSwipeAct("delete", base)).toBe("delete");
    expect(msgSwipeAct("delete", { ...base, activeChatTab: "trash" })).toBeNull();
    expect(msgSwipeAct("labels", base)).toBe("labels");
    expect(msgSwipeAct("move", base)).toBe("move");
  });
  it("仮のメール（fake-）は返信・転送のほかは使えない", () => {
    for (const c of ["read", "star", "important", "labels", "move", "archive", "delete"] as const) expect(msgSwipeAct(c, { ...base, id: "fake-1" })).toBeNull();
  });
});

describe("msgSwipeOffset / msgSwipeEnd", () => {
  it("操作のある向きは返信のスライドと同じ量で動かす", () => {
    expect(msgSwipeOffset(30, true, true)).toBe(30);
    expect(msgSwipeOffset(-30, true, true)).toBe(-30);
    expect(msgSwipeOffset(1000, true, true)).toBe(REPLY_MAX);
    expect(msgSwipeOffset(-1000, true, true)).toBe(-REPLY_MAX);
  });
  it("操作の無い向きは抵抗をつけて少しだけ", () => {
    expect(msgSwipeOffset(-1000, true, false)).toBeCloseTo(-REPLY_TRIGGER * 0.15);
    expect(msgSwipeOffset(20, false, true)).toBeCloseTo(3);
    expect(msgSwipeOffset(0, true, true)).toBe(0);
    expect(msgSwipeOffset(NaN, true, true)).toBe(0);
  });
  it("REPLY_TRIGGER に届いて、その向きに操作があるときだけ行う", () => {
    expect(msgSwipeEnd(REPLY_TRIGGER, true, true)).toBe("right");
    expect(msgSwipeEnd(REPLY_TRIGGER - 1, true, true)).toBeNull();
    expect(msgSwipeEnd(-REPLY_TRIGGER, true, true)).toBe("left");
    expect(msgSwipeEnd(-(REPLY_TRIGGER - 1), true, true)).toBeNull();
    expect(msgSwipeEnd(REPLY_MAX, false, true)).toBeNull();
    expect(msgSwipeEnd(-REPLY_MAX, true, false)).toBeNull();
    expect(msgSwipeEnd(NaN, true, true)).toBeNull();
  });
});
