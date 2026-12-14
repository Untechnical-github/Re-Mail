import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { selectedEmails, bulkTargets, bulkCount, allStarred, allRead, toggleKey, toggleAllKeys } from "./searchSelection";

const ME = "me@example.com", B = "b@example.com";
const mail = (id: string, labelIds: string[], accountId = ME, extra: Partial<Email> = {}): Email => ({ id, threadId: id, subject: "s", from: "a@example.com", to: ME, date: "", body: "", snippet: "", labelIds, accountId, ...extra });

describe("検索結果の選択と一括操作の対象", () => {
  const list = [mail("1", ["INBOX", "UNREAD"]), mail("2", []), mail("3", ["SENT"], ME, { isMe: true }), mail("4", ["TRASH", "STARRED"]), mail("1", ["INBOX"], B), mail("fake-5", ["INBOX"])];
  it("選んだメールはアカウント＋ID で引く（同じ ID のほかのアカウントのメールは別）", () => {
    expect(selectedEmails(new Set([`${B}|1`]), list, ME).map(e => e.accountId)).toEqual([B]);
    expect(selectedEmails(new Set([`${ME}|1`, `${ME}|1`]), list, ME)).toHaveLength(1);
  });
  it("場所で使えない操作は外す：アーカイブ（アーカイブ済み以外。送信済みは使える）、削除（ゴミ箱以外。送信済みは使える）、移動（送信済み以外・同じ場所以外）。仮 ID は送らない", () => {
    expect(Object.fromEntries(bulkTargets("archive", list, ME))).toEqual({ [ME]: ["1", "3", "4"], [B]: ["1"] });
    expect(Object.fromEntries(bulkTargets("delete", list, ME))).toEqual({ [ME]: ["1", "2", "3"], [B]: ["1"] });
    expect(Object.fromEntries(bulkTargets("move", list, ME, "INBOX"))).toEqual({ [ME]: ["2", "4"] });
    expect(bulkTargets("move", list, ME).size).toBe(0);
  });
  it("スター・既読・未読は、すでにその状態のメールを送らない。全部そうなら向きが変わる", () => {
    expect(Object.fromEntries(bulkTargets("unstar", list, ME))).toEqual({ [ME]: ["4"] });
    expect(bulkCount(bulkTargets("star", list, ME))).toBe(4);
    expect(Object.fromEntries(bulkTargets("read", list, ME))).toEqual({ [ME]: ["1"] });
    expect(allStarred([list[3]])).toBe(true);
    expect(allStarred(list)).toBe(false);
    expect(allRead([list[1], list[4]])).toBe(true);
    expect(allRead([])).toBe(false);
  });
  it("選択の付け外しと、表示中をすべて選ぶ／外す", () => {
    const s = toggleKey(new Set(), "a");
    expect([...s]).toEqual(["a"]);
    expect([...toggleKey(s, "a")]).toEqual([]);
    expect([...toggleAllKeys(new Set(["a"]), ["a", "b"])].sort()).toEqual(["a", "b"]);
    expect([...toggleAllKeys(new Set(["a", "b", "c"]), ["a", "b"])]).toEqual(["c"]);
  });
});
