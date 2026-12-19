import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { getFindBarBoxKey } from "./filterMatch";
import { selectedEmails, bulkTargets, bulkCount, allStarred, allImportant, allRead, toggleKey, toggleAllKeys, selectAllKeys, allKeysSelected, selectionKind, canToggleKind, singleMail, singleRoom } from "./searchSelection";

const ME = "me@example.com", B = "b@example.com";
const mail = (id: string, labelIds: string[], accountId = ME, extra: Partial<Email> = {}): Email => ({ id, threadId: id, subject: "s", from: "a@example.com", to: ME, date: "", body: "", snippet: "", labelIds, accountId, ...extra });

describe("検索結果の選択と一括操作の対象", () => {
  const list = [mail("1", ["INBOX", "UNREAD"]), mail("2", []), mail("3", ["SENT"], ME, { isMe: true }), mail("4", ["TRASH", "STARRED"]), mail("1", ["INBOX"], B), mail("fake-5", ["INBOX"])];
  it("選んだメールはアカウント＋ID で引く（同じ ID のほかのアカウントのメールは別）", () => {
    expect(selectedEmails(new Set([`${B}|1`]), list, ME).map(e => e.accountId)).toEqual([B]);
    expect(selectedEmails(new Set([`${ME}|1`, `${ME}|1`]), list, ME)).toHaveLength(1);
  });
  it("場所で使えない操作は外す：アーカイブ（アーカイブ済み以外。送信済みは使える）、削除（ゴミ箱以外。送信済みは使える）、移動（送信済みと、すでに移動先にあるもの以外）。仮 ID は送らない", () => {
    expect(Object.fromEntries(bulkTargets("archive", list, ME))).toEqual({ [ME]: ["1", "3", "4"], [B]: ["1"] });
    expect(Object.fromEntries(bulkTargets("delete", list, ME))).toEqual({ [ME]: ["1", "2", "3"], [B]: ["1"] });
    // 移動先=迷惑メール：受信箱・アーカイブ・ゴミ箱が対象（送信済みは対象外）
    expect(Object.fromEntries(bulkTargets("move", list, ME, "SPAM"))).toEqual({ [ME]: ["1", "2", "4"], [B]: ["1"] });
    // 移動先=受信箱：すでに受信箱のものは対象外
    expect(Object.fromEntries(bulkTargets("move", list, ME, "INBOX"))).toEqual({ [ME]: ["2", "4"] });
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
  it("重要マークもスターと同じく、すでにその状態のメールを送らない（どの場所でも付け外しできる）。全部付いていれば向きが変わる", () => {
    const l = [mail("1", ["INBOX", "IMPORTANT"]), mail("2", ["TRASH"]), mail("3", ["SENT", "IMPORTANT"], ME, { isMe: true }), mail("fake-4", ["INBOX"])];
    expect(Object.fromEntries(bulkTargets("important", l, ME))).toEqual({ [ME]: ["2"] });
    expect(Object.fromEntries(bulkTargets("unimportant", l, ME))).toEqual({ [ME]: ["1", "3"] });
    expect(allImportant([l[0], l[2]])).toBe(true);
    expect(allImportant(l)).toBe(false);
    expect(allImportant([])).toBe(false);
  });
  it("選択の付け外しと、表示中をすべて選ぶ／外す", () => {
    const s = toggleKey(new Set(), "a");
    expect([...s]).toEqual(["a"]);
    expect([...toggleKey(s, "a")]).toEqual([]);
    expect([...toggleAllKeys(new Set(["a"]), ["a", "b"])].sort()).toEqual(["a", "b"]);
    expect([...toggleAllKeys(new Set(["a", "b", "c"]), ["a", "b"])]).toEqual(["c"]);
  });
});

describe("送信済みのメールのアーカイブ（2026-12-15 本番の確認。README §12.1 の isActionBoxRestricted のとおり）", () => {
  it("受信箱にも入った送ったメールはアーカイブでき（INBOX を外すだけ）、外したあとも場所は送信済みのまま（検索の「アーカイブ」には出ない）", () => {
    const sentCopy = mail("s1", ["SENT", "INBOX"], ME, { from: ME, isMe: true });
    expect(getFindBarBoxKey(sentCopy)).toBe("sent");
    expect(bulkCount(bulkTargets("archive", [sentCopy], ME))).toBe(1);
    const archived = { ...sentCopy, labelIds: ["SENT"] };
    expect(getFindBarBoxKey(archived)).toBe("sent");
  });
});

describe("selectAllKeys（全選択は選択するだけ。解除はキャンセル）", () => {
  it("すべて選ばれていても解除しない", () => {
    expect([...selectAllKeys(new Set(["a", "b"]), ["a", "b"])].sort()).toEqual(["a", "b"]);
    expect([...selectAllKeys(new Set(["c"]), ["a", "b"])].sort()).toEqual(["a", "b", "c"]);
  });
});

describe("allKeysSelected（表示中のすべてが選ばれているか）", () => {
  it("表示中がすべて選ばれているときだけ true。空・一部は false", () => {
    expect(allKeysSelected(["a", "b"], ["a", "b"])).toBe(true);
    expect(allKeysSelected(["a", "b", "c"], ["a", "b"])).toBe(true);
    expect(allKeysSelected(["a"], ["a", "b"])).toBe(false);
    expect(allKeysSelected([], [])).toBe(false);
    expect(allKeysSelected(new Set(["a"]), ["a"])).toBe(true);
  });
  it("検索結果の toggleAllKeys：全部選ぶ→もう一度で全解除", () => {
    const all = toggleAllKeys(new Set(), ["a", "b"]);
    expect([...all].sort()).toEqual(["a", "b"]);
    expect(toggleAllKeys(all, ["a", "b"]).size).toBe(0);
  });
});

describe("チャットとメールの選び分け（混ぜて選ばない）", () => {
  it("最初に選んだ種類で固定し、もう一方は選べない。全部外すと解ける", () => {
    expect(selectionKind(0, 0)).toBeNull();
    expect(selectionKind(2, 0)).toBe("room");
    expect(selectionKind(0, 3)).toBe("mail");
    expect(selectionKind(1, 1)).toBe("room");
    expect(canToggleKind(null, "room")).toBe(true);
    expect(canToggleKind(null, "mail")).toBe(true);
    expect(canToggleKind("room", "mail")).toBe(false);
    expect(canToggleKind("mail", "room")).toBe(false);
    expect(canToggleKind("room", "room")).toBe(true);
  });
  it("返信・転送はメール1件のときだけ、名前の変更はチャット1件のときだけ", () => {
    const m = mail("1", ["INBOX"]);
    expect(singleMail("mail", [m])).toBe(m);
    expect(singleMail("mail", [m, mail("2", [])])).toBeNull();
    expect(singleMail("room", [m])).toBeNull();
    expect(singleMail(null, [])).toBeNull();
    expect(singleRoom("room", ["a"])).toBe("a");
    expect(singleRoom("room", ["a", "b"])).toBeNull();
    expect(singleRoom("mail", ["a"])).toBeNull();
  });
});
