import { describe, it, expect } from "vitest";
import {
  avatarInitial, avatarHue, listTime, isChatActionRestricted, chatRowActions, movedBeyondSlop, TAP_SLOP,
  swipeTabKeys, chatSwipeAct, chatSwipeOffset, chatSwipeEnd, adjacentNavPage, unreadCountOf, actionBarTabState, dragSelectRange, extendDragSelectVisited, edgeScrollStep,
} from "./chatListUi";
import { isOwnMail } from "./groupEmails";

describe("avatarInitial", () => {
  it("先頭の1文字を大文字で。空・空白だけは「?」", () => {
    expect(avatarInitial("user")).toBe("U");
    expect(avatarInitial("  山田")).toBe("山");
    expect(avatarInitial("")).toBe("?");
    expect(avatarInitial("   ")).toBe("?");
  });
  it("サロゲートペアを割らない", () => {
    expect(avatarInitial("😀abc")).toBe("😀");
  });
});

describe("avatarHue", () => {
  it("同じ名前は同じ色相、範囲は0〜359", () => {
    expect(avatarHue("Example")).toBe(avatarHue("Example"));
    for (const n of ["", "a", "Example User", "x".repeat(5000), "山田太郎"]) {
      const h = avatarHue(n);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
      expect(Number.isInteger(h)).toBe(true);
    }
  });
});

describe("listTime", () => {
  const now = new Date(2026, 11, 14, 18, 30);
  it("今日は時刻", () => {
    expect(listTime(new Date(2026, 11, 14, 9, 5), now)).toBe("9:05");
    expect(listTime(new Date(2026, 11, 14, 0, 0), now)).toBe("0:00");
  });
  it("昨日（月・年またぎも）", () => {
    expect(listTime(new Date(2026, 11, 13, 23, 59), now)).toBe("昨日");
    expect(listTime(new Date(2026, 11, 31, 10, 0), new Date(2027, 0, 1, 8, 0))).toBe("昨日");
  });
  it("今年は月日、それより前は年月日", () => {
    expect(listTime(new Date(2026, 11, 12, 10, 0), now)).toBe("12/12");
    expect(listTime(new Date(2025, 11, 14, 10, 0), now)).toBe("2025/12/14");
  });
  it("読めない日時は空", () => {
    expect(listTime("not a date", now)).toBe("");
  });
});

describe("isChatActionRestricted / chatRowActions", () => {
  const inbox = { labelIds: ["INBOX"] };
  const unread = { labelIds: ["INBOX", "UNREAD"] };
  const sent = { labelIds: ["SENT"], isMe: true };
  const trash = { labelIds: ["TRASH"] };
  it("削除：ゴミ箱と送ったメールだけなら使えない。メールが無ければ使える", () => {
    expect(isChatActionRestricted("delete", [trash, sent])).toBe(true);
    expect(isChatActionRestricted("delete", [trash, inbox])).toBe(false);
    expect(isChatActionRestricted("delete", [])).toBe(false);
  });
  it("移動：送ったメールだけなら使えない。受け取ったメールがあれば使える", () => {
    expect(isChatActionRestricted("move", [sent])).toBe(true);
    expect(isChatActionRestricted("move", [sent, inbox])).toBe(false);
    expect(isChatActionRestricted("move", [trash])).toBe(false);
    expect(isChatActionRestricted("move", [])).toBe(false);
  });
  it("向き：ピン・アーカイブは今の状態の逆、既読はすべて既読なら未読にする", () => {
    expect(chatRowActions({ emails: [inbox], readTargets: [inbox], pinned: false, archived: false })).toEqual({ pin: "pin", archive: "archive", read: "unread", canDelete: true, canMove: true });
    expect(chatRowActions({ emails: [unread], readTargets: [inbox, unread], pinned: true, archived: true })).toMatchObject({ pin: "unpin", archive: "unarchive", read: "read" });
  });
  it("読み込み済みの表示中のメールが無くても押せる（読み込んでいないメールにも当てる。向きは「既読」。2026-12-29 本人指示）", () => {
    expect(chatRowActions({ emails: [], readTargets: [], pinned: false, archived: false }).read).toBe("read");
  });
});

describe("movedBeyondSlop", () => {
  it("ずれが TAP_SLOP 以下なら長押しを続ける（境界ちょうどは続ける）", () => {
    expect(movedBeyondSlop(0, 0)).toBe(false);
    expect(movedBeyondSlop(TAP_SLOP, 0)).toBe(false);
    expect(movedBeyondSlop(TAP_SLOP + 0.1, 0)).toBe(true);
    expect(movedBeyondSlop(8, 8)).toBe(true);
    expect(movedBeyondSlop(NaN, 0)).toBe(true);
  });
});

describe("swipeTabKeys（横スライドで動かすタブ）", () => {
  const address = ["all", "a@example.com", "b@example.com"];
  const kind = ["personal", "group"];
  it("アドレスタブ・種類タブを選んだ並びを返す", () => {
    expect(swipeTabKeys("address", address, kind)).toBe(address);
    expect(swipeTabKeys("kind", address, kind)).toBe(kind);
  });
  it("どちらも動かさないときは null", () => {
    expect(swipeTabKeys("none", address, kind)).toBeNull();
    expect(swipeTabKeys("nav", address, kind)).toBeNull();
    expect(swipeTabKeys("chat", address, kind)).toBeNull();
  });
  it("切り替え先が2つ未満なら null", () => {
    expect(swipeTabKeys("address", ["all"], kind)).toBeNull();
    expect(swipeTabKeys("kind", address, [])).toBeNull();
    expect(swipeTabKeys("kind", address, ["personal", "group"])).not.toBeNull();
  });
});

describe("unreadCountOf（一覧の未読の数）", () => {
  const ME = "me@example.com";
  const isOwn = (e: { from: string; to: string; labelIds: string[]; isMe?: boolean }) => isOwnMail({ cc: undefined, ...e }, [ME]);
  it("自分が送ったメールの写し（グループ・自分あてで受信箱と未読が付いたもの）は数えない（2026-12-15）", () => {
    const list = [
      { from: "家族 <family@example.com>", to: ME, labelIds: ["INBOX", "UNREAD"] },
      { from: ME, to: "family@example.com", labelIds: ["SENT", "INBOX", "UNREAD"] },
      { from: "fake", to: "x@example.com", labelIds: ["SENT", "UNREAD"], isMe: true },
      { from: "家族 <family@example.com>", to: ME, labelIds: ["INBOX"] },
    ];
    expect(unreadCountOf(list, isOwn)).toBe(1);
    expect(unreadCountOf([], isOwn)).toBe(0);
  });
});

describe("actionBarTabState（タブごとのアクションバー。2026-12-17）", () => {
  it("アーカイブタブでは常にアーカイブ解除、ゴミ箱タブでは削除を押せない", () => {
    expect(actionBarTabState("archive", false)).toEqual({ unarchive: true, deleteDisabled: false });
    expect(actionBarTabState("trash", false)).toEqual({ unarchive: false, deleteDisabled: true });
  });
  it("ほかのタブは今までどおり（すべてアーカイブ済みのときだけ解除）", () => {
    expect(actionBarTabState("individual", false)).toEqual({ unarchive: false, deleteDisabled: false });
    expect(actionBarTabState("individual", true)).toEqual({ unarchive: true, deleteDisabled: false });
    expect(actionBarTabState("spam", false)).toEqual({ unarchive: false, deleteDisabled: false });
  });
});

describe("dragSelectRange（長押しドラッグ選択。2026-12-18）", () => {
  const rows = ["a", "b", "c", "d", "e"];
  it("選ぶ向きでは開始行から今の行までを選び、範囲の外は開始前のまま", () => {
    expect(dragSelectRange(["e"], rows, "b", "d", true)).toEqual(["e", "b", "c", "d"]);
    expect(dragSelectRange([], rows, "c", "c", true)).toEqual(["c"]);
  });
  it("指を開始位置へ戻すにつれて1件ずつ解除され、元の状態に戻る", () => {
    expect(dragSelectRange([], rows, "b", "d", true)).toEqual(["b", "c", "d"]);
    expect(dragSelectRange([], rows, "b", "c", true)).toEqual(["b", "c"]);
    expect(dragSelectRange([], rows, "b", "b", true)).toEqual(["b"]);
  });
  it("開始位置を越えて反対方向へ滑らせたらそちら側が選ばれる", () => {
    expect(dragSelectRange([], rows, "c", "a", true)).toEqual(["a", "b", "c"]);
    expect(dragSelectRange(["e"], rows, "c", "b", true)).toEqual(["e", "b", "c"]);
  });
  it("外す向きでは範囲だけを外し、戻すにつれて元の状態に戻る", () => {
    const base = ["a", "b", "c", "d", "e"];
    expect(dragSelectRange(base, rows, "b", "d", false)).toEqual(["a", "e"]);
    expect(dragSelectRange(base, rows, "b", "c", false)).toEqual(["a", "d", "e"]);
    expect(dragSelectRange(base, rows, "b", "b", false)).toEqual(["a", "c", "d", "e"]);
    expect(dragSelectRange(base, rows, "c", "a", false)).toEqual(["d", "e"]);
  });
  it("進んだ範囲を覚え、間の行も含める", () => {
    expect(extendDragSelectVisited(["b"], rows, "b", "d")).toEqual(["b", "c", "d"]);
    expect(extendDragSelectVisited(["b", "c", "d"], rows, "b", "a")).toEqual(["b", "c", "d", "a"]);
    expect(extendDragSelectVisited(["b"], rows, "x", "d")).toEqual(["b"]);
  });
  it("選ぶ向きでは、戻った範囲は開始前から選ばれていたものも解除する", () => {
    const visited = ["b", "c", "d", "e"];
    // b から e まで進んで c まで戻る。d・e は開始前から選ばれていても解除、進んでいない a はそのまま
    expect(dragSelectRange(["a", "d", "e"], rows, "b", "c", true, visited)).toEqual(["a", "b", "c"]);
    expect(dragSelectRange(["a", "d", "e"], rows, "b", "b", true, visited)).toEqual(["a", "b"]);
    // 戻してから再び進めば、その範囲はまた選ばれる
    expect(dragSelectRange(["a", "d", "e"], rows, "b", "d", true, visited)).toEqual(["a", "d", "b", "c"]);
  });
  it("反対方向へ越えたら、前に進んだ側の戻った範囲も解除する", () => {
    const visited = ["c", "d", "e", "b", "a"];
    expect(dragSelectRange(["d", "e"], rows, "c", "b", true, visited)).toEqual(["b", "c"]);
    expect(dragSelectRange(["d", "e"], rows, "c", "a", true, visited)).toEqual(["a", "b", "c"]);
  });
  it("開始行・今の行が一覧に無ければ開始前のまま", () => {
    expect(dragSelectRange(["a"], rows, "x", "c", true)).toEqual(["a"]);
    expect(dragSelectRange(["a"], rows, "b", "x", true)).toEqual(["a"]);
  });
});

describe("edgeScrollStep（長押しドラッグ選択の自動スクロール）", () => {
  it("端から離れていれば0、端に近いほど速い", () => {
    expect(edgeScrollStep(300, 100, 700)).toBe(0);
    expect(edgeScrollStep(160, 100, 700)).toBeLessThan(0);
    expect(edgeScrollStep(100, 100, 700)).toBe(-18);
    expect(edgeScrollStep(640, 100, 700)).toBeGreaterThan(0);
    expect(edgeScrollStep(700, 100, 700)).toBe(18);
  });
  it("壊れた値では動かさない", () => {
    expect(edgeScrollStep(NaN, 100, 700)).toBe(0);
    expect(edgeScrollStep(100, 700, 100)).toBe(0);
  });
});

describe("chatSwipeAct（横スライドでチャットの操作）", () => {
  const unread = { labelIds: ["INBOX", "UNREAD"] };
  const read = { labelIds: ["INBOX"] };
  const base = { emails: [unread], readTargets: [unread], pinned: false, archived: false, activeChatTab: "individual" };
  it("既読：未読があれば既読、すべて既読なら未読、対象のメールが無ければ使えない", () => {
    expect(chatSwipeAct("none", base)).toBeNull();
    expect(chatSwipeAct("read", base)).toBe("read");
    expect(chatSwipeAct("read", { ...base, emails: [read], readTargets: [read] })).toBe("unread");
    expect(chatSwipeAct("read", { ...base, readTargets: [] })).toBe("read");
  });
  it("ピン留め：留めてあれば外す", () => {
    expect(chatSwipeAct("pin", base)).toBe("pin");
    expect(chatSwipeAct("pin", { ...base, pinned: true })).toBe("unpin");
  });
  it("アーカイブ：アーカイブ済み・アーカイブタブでは解除", () => {
    expect(chatSwipeAct("archive", base)).toBe("archive");
    expect(chatSwipeAct("archive", { ...base, archived: true })).toBe("unarchive");
    expect(chatSwipeAct("archive", { ...base, activeChatTab: "archive" })).toBe("unarchive");
  });
  it("削除：ゴミ箱タブ・ゴミ箱と送ったメールだけのチャットでは使えない", () => {
    expect(chatSwipeAct("delete", base)).toBe("delete");
    expect(chatSwipeAct("delete", { ...base, activeChatTab: "trash" })).toBeNull();
    expect(chatSwipeAct("delete", { ...base, emails: [{ labelIds: ["TRASH"] }, { labelIds: ["SENT"] }] })).toBeNull();
  });
});

describe("chatSwipeOffset / chatSwipeEnd（行の横スライド）", () => {
  it("操作のある向きは指どおり、行の幅まで。無い向きは抵抗をつける", () => {
    expect(chatSwipeOffset(100, 400, true, true)).toBe(100);
    expect(chatSwipeOffset(-500, 400, true, true)).toBe(-400);
    expect(chatSwipeOffset(100, 400, false, true)).toBeCloseTo(15);
    expect(chatSwipeOffset(-100, 400, true, false)).toBeCloseTo(-15);
    expect(chatSwipeOffset(Number.NaN, 400, true, true)).toBe(0);
    expect(chatSwipeOffset(100, 0, true, true)).toBe(0);
  });
  it("幅の4割を超えたらその向きの操作。境目ちょうどは戻す", () => {
    expect(chatSwipeEnd(161, 400, 0, true, true)).toBe("right");
    expect(chatSwipeEnd(-161, 400, 0, true, true)).toBe("left");
    expect(chatSwipeEnd(160, 400, 0, true, true)).toBeNull();
    expect(chatSwipeEnd(161, 400, 0, false, true)).toBeNull();
  });
  it("速く払ったら短くても操作（60px以下・逆向きの払いは戻す）", () => {
    expect(chatSwipeEnd(61, 400, 0.6, true, true)).toBe("right");
    expect(chatSwipeEnd(60, 400, 0.6, true, true)).toBeNull();
    expect(chatSwipeEnd(80, 400, -0.6, true, true)).toBeNull();
    expect(chatSwipeEnd(-80, 400, -0.6, true, true)).toBe("left");
  });
});

describe("adjacentNavPage（横スライドでナビゲーションバー）", () => {
  it("ホーム→検索→設定の順。端は null", () => {
    expect(adjacentNavPage("home", 1)).toBe("search");
    expect(adjacentNavPage("search", 1)).toBe("settings");
    expect(adjacentNavPage("settings", 1)).toBeNull();
    expect(adjacentNavPage("settings", -1)).toBe("search");
    expect(adjacentNavPage("home", -1)).toBeNull();
  });
});
