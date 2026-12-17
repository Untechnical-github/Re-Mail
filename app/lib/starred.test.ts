import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { isStarred, applyStarLabels, isListedStarred, starredRooms, importantRooms, isListedImportant, isListedUnread, isListedAttachment, unreadRooms, attachmentRooms, legacyPinsToStar, normalizeFilterAction, markedRooms } from "./starred";
import { starLabelChange } from "./mailboxOps";
import { isActionBoxRestricted, parseChatListTab } from "./filterMatch";

const mail = (id: string, labelIds: string[], date = "Mon, 1 Dec 2026 10:00:00 +0900"): Email => ({ id, threadId: id, subject: "s", from: "a@example.com", to: "b@example.com", date, body: "", snippet: "", labelIds });

describe("スターの付け外し（Gmail の STARRED ラベル）", () => {
  it("starLabelChange は付けるなら STARRED を足し、外すなら外す（ほかのラベルは触らない）", () => {
    expect(starLabelChange(true)).toEqual({ addLabelIds: ["STARRED"], removeLabelIds: [] });
    expect(starLabelChange(false)).toEqual({ addLabelIds: [], removeLabelIds: ["STARRED"] });
  });
  it("applyStarLabels は画面の一覧に先に当てる。付けたあと外す（逆）と元に戻る。重ねて付けても1つ", () => {
    const e = mail("a1", ["INBOX", "UNREAD"]);
    const on = applyStarLabels(e, true);
    expect(on.labelIds).toEqual(["INBOX", "UNREAD", "STARRED"]);
    expect(isStarred(on)).toBe(true);
    expect(applyStarLabels(on, true).labelIds.filter(l => l === "STARRED")).toHaveLength(1);
    expect(applyStarLabels(on, false).labelIds).toEqual(["INBOX", "UNREAD"]);
    expect(e.labelIds).toEqual(["INBOX", "UNREAD"]);
  });
  it("ゴミ箱・迷惑メールのメールのスターは外さずそのまま（表示は Gmail の値）が、スター付きタブには出さない", () => {
    expect(isStarred(mail("t", ["TRASH", "STARRED"]))).toBe(true);
    expect(isListedStarred(mail("t", ["TRASH", "STARRED"]))).toBe(false);
    expect(isListedStarred(mail("s", ["SPAM", "STARRED"]))).toBe(false);
    expect(isListedStarred(mail("fake-1", ["STARRED"]))).toBe(false);
    expect(isListedStarred(mail("a", ["STARRED"]))).toBe(true);
  });
  it("スターはどの場所のメールにも付けられる（フィルターの実行 star に場所の制限が無い）", () => {
    for (const box of ["inbox", "archive", "sent", "spam", "trash"] as const) expect(isActionBoxRestricted("star", box)).toBe(false);
  });
});

describe("starredRooms（スター付きタブのチャット）", () => {
  const grouped = {
    "A": [mail("1", ["INBOX", "STARRED"], "Tue, 2 Dec 2026 10:00:00 +0900"), mail("2", ["INBOX"])],
    "B": [mail("3", ["INBOX"])],
    "C": [mail("4", [], "Wed, 3 Dec 2026 10:00:00 +0900"), mail("5", ["STARRED"], "Mon, 1 Dec 2026 09:00:00 +0900")],
    "D": [mail("6", ["TRASH", "STARRED"])],
    "E": [mail("7", ["INBOX", "STARRED"], "Thu, 4 Dec 2026 10:00:00 +0900")],
    "F": [mail("8", ["INBOX", "STARRED"], "Fri, 5 Dec 2026 10:00:00 +0900")],
  } as Record<string, Email[]>;
  it("スター付きでゴミ箱・迷惑メールでないメールを含むチャットだけ。アーカイブしたチャットは出さない。表示中の場所の外（アーカイブ）のメールだけのチャットも出す", () => {
    const rooms = starredRooms(grouped, { archived: r => r === "F", pinned: () => false });
    expect(rooms).toEqual(["E", "A", "C"]);
    // C は最新のメールがスター付きでなくても、並びはスター付きメールの日時（C は 12/1、A は 12/2）で決まる
  });
  it("チャットのピン留めが先、そのあとは新しい順（個人・グループの区別なく同じ扱い）", () => {
    expect(starredRooms(grouped, { archived: () => false, pinned: r => r === "A" })).toEqual(["A", "F", "E", "C"]);
  });
  it("スター付きが1通も無ければ空", () => {
    expect(starredRooms({ X: [mail("9", ["INBOX"])] } as Record<string, Email[]>, { archived: () => false, pinned: () => false })).toEqual([]);
  });
});

describe("markedRooms（各タブの並び：最新の印付きメールの日時）", () => {
  const grouped = {
    // A: 最新のメールは新しいが OTP ではない（OTP は古い）。B: OTP が新しい
    A: [mail("1", ["INBOX"], "Fri, 5 Dec 2026 10:00:00 +0900"), mail("2", ["STARRED"], "Mon, 1 Dec 2026 10:00:00 +0900")],
    B: [mail("3", ["STARRED"], "Wed, 3 Dec 2026 10:00:00 +0900")],
    C: [mail("4", ["STARRED"], "Tue, 2 Dec 2026 10:00:00 +0900")],
  } as Record<string, Email[]>;
  const none = { archived: () => false, pinned: () => false };
  it("印付きメールの最新の日時の新しい順（印の付いていない新しいメールは並びに使わない）。ピン留めは先", () => {
    expect(markedRooms(grouped, isListedStarred, none)).toEqual(["B", "C", "A"]);
    expect(markedRooms(grouped, isListedStarred, { ...none, pinned: r => r === "A" })).toEqual(["A", "B", "C"]);
  });
});

describe("importantRooms（重要タブのチャット。スター付きと同じ作り）", () => {
  const grouped = {
    "A": [mail("1", ["INBOX", "IMPORTANT"], "Tue, 2 Dec 2026 10:00:00 +0900")],
    "B": [mail("2", ["INBOX", "STARRED"])],
    "C": [mail("3", ["IMPORTANT"], "Wed, 3 Dec 2026 10:00:00 +0900")],
    "D": [mail("4", ["SPAM", "IMPORTANT"])],
    "E": [mail("fake-5", ["IMPORTANT"])],
  } as Record<string, Email[]>;
  it("重要マークがあり、ゴミ箱・迷惑メール・送信直後の仮のものでないメールを含むチャット。アーカイブ済みは出さない。ピン留めが先", () => {
    expect(importantRooms(grouped, { archived: () => false, pinned: () => false })).toEqual(["C", "A"]);
    expect(importantRooms(grouped, { archived: r => r === "C", pinned: () => false })).toEqual(["A"]);
    expect(importantRooms(grouped, { archived: () => false, pinned: r => r === "A" })).toEqual(["A", "C"]);
    expect(isListedImportant(mail("9", ["TRASH", "IMPORTANT"]))).toBe(false);
  });
});

describe("以前のメッセージのピン留めの移行（スターへ）", () => {
  it("ピン留めが付いていた行だけをスターを付ける対象にする（重なりは1つ。アカウントが空なら既定のアカウント）", () => {
    const rows = [
      { chat_id: "m1", account_email: "a@example.com", is_pinned: 1 },
      { chat_id: "m2", account_email: null, is_pinned: 1 },
      { chat_id: "m3", account_email: "a@example.com", is_pinned: 0 },
      { chat_id: "m1", account_email: "A@example.com", is_pinned: 1 },
      { chat_id: "m4", account_email: "b@example.com", is_pinned: null },
      { chat_id: "", account_email: "a@example.com", is_pinned: 1 },
    ];
    expect(legacyPinsToStar(rows, "main@example.com")).toEqual([
      { account: "a@example.com", messageId: "m1" },
      { account: "main@example.com", messageId: "m2" },
    ]);
  });
});

describe("フィルターの実行の読み替え（pin → star）", () => {
  it("以前の「ピン留め」はスターを付けるとして読み、ほかの値はそのまま", () => {
    expect(normalizeFilterAction("pin")).toBe("star");
    expect(normalizeFilterAction("archive")).toBe("archive");
    expect(normalizeFilterAction("hide")).toBe("hide");
    expect(normalizeFilterAction(undefined)).toBeUndefined();
  });
});

describe("種類タブの値", () => {
  it("スター付き・追加したタブの値を読む。壊れた値・旧フィルターは個人", () => {
    expect(parseChatListTab("starred")).toBe("starred");
    expect(parseChatListTab("important")).toBe("important");
    expect(parseChatListTab("custom:abc12345")).toBe("custom:abc12345");
    expect(parseChatListTab("custom:AB")).toBe("individual");
    expect(parseChatListTab("custom:")).toBe("individual");
    expect(parseChatListTab("filter")).toBe("individual");
  });
});

describe("未読・添付タブ", () => {
  it("未読でゴミ箱・迷惑メール・仮のものでないメールだけ。既読になったら対象から外れる", () => {
    expect(isListedUnread(mail("a", ["INBOX", "UNREAD"]))).toBe(true);
    expect(isListedUnread(mail("a", ["INBOX"]))).toBe(false);
    expect(isListedUnread(mail("a", ["TRASH", "UNREAD"]))).toBe(false);
    expect(isListedUnread(mail("a", ["SPAM", "UNREAD"]))).toBe(false);
    expect(isListedUnread(mail("fake-1", ["UNREAD"]))).toBe(false);
  });
  it("添付は一覧か hasAttachment の印で判定し、ゴミ箱・迷惑メール・仮のものは出さない", () => {
    const withList = { ...mail("a", ["INBOX"]), attachments: [{ filename: "a.pdf", mimeType: "application/pdf", size: 1 }] };
    const marked = { ...mail("b", ["INBOX"]), hasAttachment: true };
    expect(isListedAttachment(withList)).toBe(true);
    expect(isListedAttachment(marked)).toBe(true);
    expect(isListedAttachment(mail("c", ["INBOX"]))).toBe(false);
    expect(isListedAttachment({ ...marked, labelIds: ["TRASH"] })).toBe(false);
    expect(isListedAttachment({ ...marked, id: "fake-1" })).toBe(false);
  });
  it("チャットは対象メールを含むものだけ、対象メールの新しい順。アーカイブ済みは出さない", () => {
    const grouped = {
      A: [mail("1", ["INBOX", "UNREAD"], "Mon, 1 Dec 2026 10:00:00 +0900")],
      B: [mail("2", ["INBOX", "UNREAD"], "Tue, 2 Dec 2026 10:00:00 +0900")],
      C: [mail("3", ["INBOX"])],
    } as Record<string, Email[]>;
    expect(unreadRooms(grouped, { archived: r => r === "B", pinned: () => false })).toEqual(["A"]);
    const groupedAtt = {
      A: [{ ...mail("1", ["INBOX"], "Mon, 1 Dec 2026 10:00:00 +0900"), hasAttachment: true }],
      B: [mail("2", ["INBOX"], "Tue, 2 Dec 2026 10:00:00 +0900")],
    } as Record<string, Email[]>;
    expect(attachmentRooms(groupedAtt, { archived: () => false, pinned: () => false })).toEqual(["A"]);
  });
  it("保存したタブの値として読める", () => {
    expect(parseChatListTab("unread")).toBe("unread");
    expect(parseChatListTab("attachment")).toBe("attachment");
  });
});
