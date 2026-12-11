import { describe, it, expect } from "vitest";
import { DEFAULT_VISIBLE_BOXES, boxSearchTerms, isInVisibleBoxes, isShownEmail, shouldListChat } from "./visibleBoxes";

const inbox = { id: "a1", labelIds: ["INBOX"] };
const sent = { id: "a2", labelIds: ["SENT"] };
const archived = { id: "a3", labelIds: [] as string[] };
const spam = { id: "a4", labelIds: ["SPAM"] };
const trash = { id: "a5", labelIds: ["TRASH"] };
const sentInTrash = { id: "a6", labelIds: ["SENT", "TRASH"] };

describe("表示中の場所", () => {
  it("通常は受信箱と送信済みだけ（アーカイブ・迷惑メール・ゴミ箱は出さない）", () => {
    expect(isInVisibleBoxes(inbox, DEFAULT_VISIBLE_BOXES)).toBe(true);
    expect(isInVisibleBoxes(sent, DEFAULT_VISIBLE_BOXES)).toBe(true);
    expect(isInVisibleBoxes(archived, DEFAULT_VISIBLE_BOXES)).toBe(false);
    expect(isInVisibleBoxes(spam, DEFAULT_VISIBLE_BOXES)).toBe(false);
    expect(isInVisibleBoxes(trash, DEFAULT_VISIBLE_BOXES)).toBe(false);
  });
  it("送信済みはほかのラベルより優先する（ゴミ箱にある送ったメールも送信済み）", () => {
    expect(isInVisibleBoxes(sentInTrash, DEFAULT_VISIBLE_BOXES)).toBe(true);
    expect(isInVisibleBoxes({ labelIds: [], isMe: true }, DEFAULT_VISIBLE_BOXES)).toBe(true);
  });
  it("読み込みボタンで読み込んだメールは、ほかの場所のものでも出す（配列でも Set でも）", () => {
    expect(isShownEmail(archived, DEFAULT_VISIBLE_BOXES, [])).toBe(false);
    expect(isShownEmail(archived, DEFAULT_VISIBLE_BOXES, ["a3"])).toBe(true);
    expect(isShownEmail(spam, DEFAULT_VISIBLE_BOXES, new Set(["a4"]))).toBe(true);
  });
});

describe("shouldListChat", () => {
  const boxes = DEFAULT_VISIBLE_BOXES;
  it("表示中の場所のメールが1通以上あれば出す", () => {
    expect(shouldListChat({ emails: [archived, inbox], boxes, revealed: [] })).toBe(true);
  });
  it("アーカイブだけ・迷惑メールとゴミ箱だけのチャットは出さない", () => {
    expect(shouldListChat({ emails: [archived], boxes, revealed: [] })).toBe(false);
    expect(shouldListChat({ emails: [spam, trash], boxes, revealed: [] })).toBe(false);
  });
  it("読み込みボタンで読み込んだメールがあれば出す", () => {
    expect(shouldListChat({ emails: [archived], boxes, revealed: ["a3"] })).toBe(true);
  });
  it("ピン留めしたチャットは、表示中の場所のメールが無くても出す", () => {
    expect(shouldListChat({ emails: [archived], boxes, revealed: [], isPinned: true })).toBe(true);
    expect(shouldListChat({ emails: [], boxes, revealed: [], isPinned: true })).toBe(true);
  });
  it("手動で作ったメール0通のグループは出し続ける。アーカイブだけのグループは出さない", () => {
    expect(shouldListChat({ emails: [], boxes, revealed: [], isManualGroup: true })).toBe(true);
    expect(shouldListChat({ emails: [archived], boxes, revealed: [], isManualGroup: true })).toBe(false);
    expect(shouldListChat({ emails: [], boxes, revealed: [] })).toBe(false);
  });
  it("まだ送っていない下書きチャットは出す", () => {
    expect(shouldListChat({ emails: [], boxes, revealed: [], isDraft: true })).toBe(true);
  });
  it("アーカイブしたチャットは、あとから送ったメールがあっても出さない（ピン留めは例外のまま）", () => {
    expect(shouldListChat({ emails: [sent, archived], boxes, revealed: [], isArchivedChat: true })).toBe(false);
    expect(shouldListChat({ emails: [sent], boxes, revealed: [], isArchivedChat: true, isPinned: true })).toBe(true);
  });
});

describe("boxSearchTerms（一覧の取得で場所を絞る検索語）", () => {
  it("送信済みは from:me と in:sent の両方（プラスエイリアスから送ったメールは from:me に一致しないため）", () => {
    expect(boxSearchTerms(DEFAULT_VISIBLE_BOXES)).toEqual(["in:inbox", "from:me", "in:sent"]);
  });
  it("選んだ場所だけ。何も選ばなければ空", () => {
    expect(boxSearchTerms({ inbox: true })).toEqual(["in:inbox"]);
    expect(boxSearchTerms({ spam: true, trash: true })).toEqual(["in:spam", "in:trash"]);
    expect(boxSearchTerms({})).toEqual([]);
  });
});
