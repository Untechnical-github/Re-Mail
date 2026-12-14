import { describe, it, expect } from "vitest";
import {
  avatarInitial, avatarHue, listTime, isChatActionRestricted, chatRowActions, movedBeyondSlop, TAP_SLOP,
  horizontalSwipeOwner, LIST_EDGE_ZONE, rowSwipeOffset, rowSwipeEnd, ROW_REVEAL, unreadCountOf,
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
  it("移動：送ったメールだけなら使えない", () => {
    expect(isChatActionRestricted("move", [sent])).toBe(true);
    expect(isChatActionRestricted("move", [sent, trash])).toBe(false);
  });
  it("向き：ピン・アーカイブは今の状態の逆、既読はすべて既読なら未読にする", () => {
    expect(chatRowActions({ emails: [inbox], readTargets: [inbox], pinned: false, archived: false })).toEqual({ pin: "pin", archive: "archive", read: "unread", canDelete: true, canMove: true });
    expect(chatRowActions({ emails: [unread], readTargets: [inbox, unread], pinned: true, archived: true })).toMatchObject({ pin: "unpin", archive: "unarchive", read: "read" });
  });
  it("既読／未読にするメールが無ければ押せない（null）", () => {
    expect(chatRowActions({ emails: [], readTargets: [], pinned: false, archived: false }).read).toBeNull();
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

describe("horizontalSwipeOwner", () => {
  const w = 400;
  it("両方使えるとき：端はタブ、内側は行（境界ちょうどは行）", () => {
    expect(horizontalSwipeOwner({ startX: 5, width: w, onRow: true, rowSwipe: true, tabSwipe: true })).toBe("tabs");
    expect(horizontalSwipeOwner({ startX: w - 5, width: w, onRow: true, rowSwipe: true, tabSwipe: true })).toBe("tabs");
    expect(horizontalSwipeOwner({ startX: LIST_EDGE_ZONE, width: w, onRow: true, rowSwipe: true, tabSwipe: true })).toBe("row");
    expect(horizontalSwipeOwner({ startX: LIST_EDGE_ZONE - 1, width: w, onRow: true, rowSwipe: true, tabSwipe: true })).toBe("tabs");
    expect(horizontalSwipeOwner({ startX: 200, width: w, onRow: true, rowSwipe: true, tabSwipe: true })).toBe("row");
  });
  it("行の外・行のスワイプが使えない（選択モード中など）ときはタブ、タブも使えなければ無し", () => {
    expect(horizontalSwipeOwner({ startX: 200, width: w, onRow: false, rowSwipe: true, tabSwipe: true })).toBe("tabs");
    expect(horizontalSwipeOwner({ startX: 200, width: w, onRow: true, rowSwipe: false, tabSwipe: true })).toBe("tabs");
    expect(horizontalSwipeOwner({ startX: 200, width: w, onRow: true, rowSwipe: false, tabSwipe: false })).toBeNull();
  });
  it("タブが1つ（タブの切り替えが無い）なら端でも行", () => {
    expect(horizontalSwipeOwner({ startX: 5, width: w, onRow: true, rowSwipe: true, tabSwipe: false })).toBe("row");
  });
  it("狭い一覧では端の幅を4分の1までにする", () => {
    expect(horizontalSwipeOwner({ startX: 30, width: 100, onRow: true, rowSwipe: true, tabSwipe: true })).toBe("row");
  });
});

describe("rowSwipeOffset", () => {
  const w = 400;
  it("右は行の幅まで", () => {
    expect(rowSwipeOffset(100, w, false)).toBe(100);
    expect(rowSwipeOffset(1000, w, false)).toBe(w);
  });
  it("左はボタンの幅まではそのまま、超えた分は抵抗をつけ、幅を超えない", () => {
    expect(rowSwipeOffset(-ROW_REVEAL, w, false)).toBe(-ROW_REVEAL);
    expect(rowSwipeOffset(-ROW_REVEAL - 100, w, false)).toBeCloseTo(-ROW_REVEAL - 30);
    expect(rowSwipeOffset(-100000, w, false)).toBe(-w);
  });
  it("開いた状態からは、開いた位置を起点にする", () => {
    expect(rowSwipeOffset(0, w, true)).toBe(-ROW_REVEAL);
    expect(rowSwipeOffset(ROW_REVEAL, w, true)).toBe(0);
  });
  it("読めない値・幅0は動かさない", () => {
    expect(rowSwipeOffset(NaN, w, false)).toBe(0);
    expect(rowSwipeOffset(50, 0, true)).toBe(-ROW_REVEAL);
  });
});

describe("rowSwipeEnd", () => {
  const w = 400;
  it("右：幅の35％を超えたらアーカイブ（ちょうどは戻す）、速く払えば短くてもアーカイブ", () => {
    expect(rowSwipeEnd(w * 0.35, w, 0)).toBe("close");
    expect(rowSwipeEnd(w * 0.35 + 1, w, 0)).toBe("archive");
    expect(rowSwipeEnd(41, w, 0.6)).toBe("archive");
    expect(rowSwipeEnd(40, w, 0.6)).toBe("close");
  });
  it("左：ボタンの半分を超えたら開く、速く払えば短くても開く", () => {
    expect(rowSwipeEnd(-ROW_REVEAL / 2, w, 0)).toBe("close");
    expect(rowSwipeEnd(-ROW_REVEAL / 2 - 1, w, 0)).toBe("open");
    expect(rowSwipeEnd(-21, w, -0.6)).toBe("open");
  });
  it("戻す向きに速く払ったら戻す", () => {
    expect(rowSwipeEnd(-ROW_REVEAL, w, 0.6)).toBe("close");
    expect(rowSwipeEnd(w * 0.5, w, -0.6)).toBe("close");
  });
  it("0・読めない値は戻す", () => {
    expect(rowSwipeEnd(0, w, 1)).toBe("close");
    expect(rowSwipeEnd(NaN, w, 0)).toBe("close");
    expect(rowSwipeEnd(100, 0, 0)).toBe("close");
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
