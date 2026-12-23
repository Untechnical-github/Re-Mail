import { describe, it, expect } from "vitest";
import {
  bubbleCornerClass, talkSwipeOwner, talkSwipeOwnerFor, msgSwipeAct, msgSwipeOffset, msgSwipeEnd, EDGE_BACK_ZONE,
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

describe("talkSwipeOwnerFor（設定のメッセージの「ジェスチャー」）", () => {
  const base = { startX: 100, dx: 20, onBubble: true, edgeBack: true, replySwipe: true };
  it("チャットを移動（未設定も同じ）は今までと同じ", () => {
    for (const mode of [undefined, "chat"] as const) {
      expect(talkSwipeOwnerFor(mode, { ...base, startX: 0 })).toBe("back");
      expect(talkSwipeOwnerFor(mode, base)).toBe("reply");
      expect(talkSwipeOwnerFor(mode, { ...base, dx: -20 })).toBeNull();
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
  });
});

describe("msgSwipeAct", () => {
  const base = { id: "m1", labelIds: ["INBOX"], activeChatTab: "individual", readSyncOn: true };
  it("返信・転送はそのまま（仮のメールでも）", () => {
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
