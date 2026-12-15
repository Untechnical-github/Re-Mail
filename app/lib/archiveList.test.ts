import { describe, it, expect } from "vitest";
import {
  ARCHIVE_BASE_QUERY, BOX_LIST, boxSearchQuery, isMailInBox, mergeBoxPage, MAX_ARCHIVE_SEARCH_LENGTH, MAX_ARCHIVE_SEARCH_WORDS, archiveSearchWords, archiveSearchQuery, isArchivedMail, mergeArchivePage,
  moveGroupsFor, removeDone, archivedChatRowsFor, filterArchivedChatRows, toggleSelected, allVisibleSelected, toggleAllVisible, type ArchivedChatRow,
} from "./archiveList";
import { labelChangeFor } from "./mailboxOps";
import { asLocalKey, encodeRoomKey, type RoomKeyStr } from "./roomKey";
import type { ArchiveRef } from "./chatArchive";
import type { Email } from "../types/email";

const ME = "me@example.com";
const mk = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "件名", from: "a@example.com", to: ME, date: "2026-01-02T00:00:00.000Z", body: "", snippet: "", labelIds: [], ...o });

describe("archiveSearchQuery", () => {
  it("検索語が無ければアーカイブの条件だけ（受信箱・送信済み・下書き・迷惑メール・ゴミ箱を除く）", () => {
    expect(archiveSearchQuery("")).toBe("-in:inbox -in:sent -in:drafts -in:spam -in:trash");
    expect(archiveSearchQuery("   ")).toBe(ARCHIVE_BASE_QUERY);
  });
  it("語は引用符で囲んだ語句にして AND でつなぐ", () => {
    expect(archiveSearchQuery("請求書  田中")).toBe(`${ARCHIVE_BASE_QUERY} "請求書" "田中"`);
    expect(archiveSearchQuery("a@example.com")).toBe(`${ARCHIVE_BASE_QUERY} "a@example.com"`);
  });
  it("演算子・括弧・否定も語句の中の文字にし、アーカイブの条件の外に出られない", () => {
    const q = archiveSearchQuery("x OR in:inbox (in:sent) -in:inbox {label:x}");
    expect(q.startsWith(`${ARCHIVE_BASE_QUERY} `)).toBe(true);
    expect(q.slice(ARCHIVE_BASE_QUERY.length)).toBe(` "x" "OR" "in:inbox" "(in:sent)" "-in:inbox" "{label:x}"`);
  });
  it("引用符（全角の引用符も）と制御文字では語句を閉じさせない", () => {
    expect(archiveSearchQuery(`a" OR in:inbox "b`)).toBe(`${ARCHIVE_BASE_QUERY} "a" "OR" "in:inbox" "b"`);
    expect(archiveSearchQuery("“x”\n\ty")).toBe(`${ARCHIVE_BASE_QUERY} "x" "y"`);
    expect(archiveSearchQuery(`"""`)).toBe(ARCHIVE_BASE_QUERY);
    // 組み立てた式の引用符は必ず対になる
    const q = archiveSearchQuery(`"a "b" c"" OR "`);
    expect((q.match(/"/g) || []).length % 2).toBe(0);
  });
  it("長さと語の数に上限がある（同じ語は1回）", () => {
    expect(archiveSearchWords("a ".repeat(50))).toEqual(["a"]);
    const many = Array.from({ length: 30 }, (_, i) => `w${i}`).join(" ");
    expect(archiveSearchWords(many)).toHaveLength(MAX_ARCHIVE_SEARCH_WORDS);
    const long = "x".repeat(MAX_ARCHIVE_SEARCH_LENGTH + 50);
    expect(archiveSearchWords(long)).toEqual(["x".repeat(MAX_ARCHIVE_SEARCH_LENGTH)]);
  });
});

describe("isArchivedMail / mergeArchivePage", () => {
  it("受信箱・送信済み・迷惑メール・ゴミ箱・下書きはアーカイブではない", () => {
    expect(isArchivedMail(mk({ id: "1", labelIds: [] }))).toBe(true);
    expect(isArchivedMail(mk({ id: "2", labelIds: ["UNREAD", "CATEGORY_UPDATES"] }))).toBe(true);
    for (const l of ["INBOX", "SENT", "SPAM", "TRASH", "DRAFT"]) expect(isArchivedMail(mk({ id: l, labelIds: [l] }))).toBe(false);
    expect(isArchivedMail(mk({ id: "me", isMe: true }))).toBe(false);
  });
  it("ページを後ろに足し、重複とアーカイブでないものは足さない", () => {
    const cur = [mk({ id: "1" }), mk({ id: "2" })];
    const merged = mergeArchivePage(cur, [mk({ id: "2" }), mk({ id: "3" }), mk({ id: "4", labelIds: ["INBOX"] }), mk({ id: "3" })]);
    expect(merged.map(e => e.id)).toEqual(["1", "2", "3"]);
  });
  it("受信箱に戻せたものだけを一覧と選択から外す", () => {
    const r = removeDone([mk({ id: "1" }), mk({ id: "2" }), mk({ id: "3" })], ["1", "2"], ["1", "3"]);
    expect(r.list.map(e => e.id)).toEqual(["2"]);
    expect(r.selected).toEqual(["2"]);
  });
});

describe("archivedChatRowsFor / filterArchivedChatRows", () => {
  const OTHER = "other@example.com";
  const room = (acc: string, key: string, own?: string) => encodeRoomKey(acc, asLocalKey(key), own);
  const rA = room(ME, "a@example.com");
  const rG = room(ME, "auto:b@example.com,c@example.com", "sales@example.com");
  const rOld = room(ME, "d@example.com");
  const filters = [
    { account: ME, filterId: "f1", addresses: ["a@example.com"], ownAddress: null },
    { account: ME, filterId: "f2", addresses: ["b@example.com", "c@example.com"], ownAddress: "sales@example.com" },
    { account: ME, filterId: "f3", addresses: ["z@example.com"], ownAddress: null },
    { account: OTHER, filterId: "f4", addresses: ["a@example.com"], ownAddress: null },
  ];
  const archived = new Map<RoomKeyStr, ArchiveRef>([
    [rA, { kind: "gmail", ...filters[0] }],
    [rG, { kind: "gmail", ...filters[1] }],
    [rOld, { kind: "legacy", ruleKey: encodeRoomKey(ME, asLocalKey("filter:archive-3")) }],
  ]);
  const describeRoom = (r: RoomKeyStr) => r === rG
    ? { name: "Bさん、Cさん", isGroup: true, addresses: ["b@example.com", "c@example.com"] }
    : { name: r === rA ? "Aさん" : "Dさん", isGroup: false, addresses: [r === rA ? "a@example.com" : "d@example.com"] };
  const rows = archivedChatRowsFor(ME, filters, archived, describeRoom);

  it("そのアカウントの Gmail のチャットのアーカイブのフィルターごとに1行（チャットが分かればその名前、無ければアドレス）と、まだ移していない以前の行", () => {
    expect(rows.map(r => r.key).sort()).toEqual(["gmail:f1", "gmail:f2", "gmail:f3", `legacy:${rOld}`].sort());
    expect(rows.find(r => r.key === "gmail:f2")).toMatchObject({ room: rG, isGroup: true, ownAddress: "sales@example.com", name: "Bさん、Cさん" });
    expect(rows.find(r => r.key === "gmail:f3")).toMatchObject({ room: null, name: "z@example.com", isGroup: false, ownAddress: ME });
    expect(rows.find(r => r.key === "gmail:f1")?.ownAddress).toBe(ME);
    expect(archivedChatRowsFor(OTHER, filters, archived, describeRoom).map(r => r.key)).toEqual(["gmail:f4"]);
  });
  it("チャット名・相手／参加者のアドレス・自分のアドレスで、すべての語を含むものに絞る", () => {
    expect(filterArchivedChatRows(rows, "")).toHaveLength(4);
    expect(filterArchivedChatRows(rows, "aさん").map(r => r.key)).toEqual(["gmail:f1"]);
    expect(filterArchivedChatRows(rows, "C@EXAMPLE").map(r => r.key)).toEqual(["gmail:f2"]);
    expect(filterArchivedChatRows(rows, "sales@").map(r => r.key)).toEqual(["gmail:f2"]);
    expect(filterArchivedChatRows(rows, "me@example.com d@").map(r => r.room)).toEqual([rOld]);
    expect(filterArchivedChatRows(rows, "zzz")).toEqual([]);
    // 正規表現の記号でも落ちない
    expect(filterArchivedChatRows(rows, "(.*[")).toEqual([]);
  });
  it("壊れたキーの以前の行は飛ばす", () => {
    const broken = new Map<RoomKeyStr, ArchiveRef>([["broken" as RoomKeyStr, { kind: "legacy", ruleKey: rOld }]]);
    expect(archivedChatRowsFor(ME, [], broken, describeRoom) as ArchivedChatRow[]).toEqual([]);
  });
});

describe("選択", () => {
  it("1つずつ切り替える", () => {
    expect(toggleSelected([], "a")).toEqual(["a"]);
    expect(toggleSelected(["a", "b"], "a")).toEqual(["b"]);
  });
  it("表示中の全選択：すべて選ばれていれば表示中の分を外し、そうでなければ足す。表示外の選択は残す", () => {
    expect(allVisibleSelected([], [])).toBe(false);
    expect(allVisibleSelected(["a", "b", "x"], ["a", "b"])).toBe(true);
    expect(toggleAllVisible(["x", "a"], ["a", "b"])).toEqual(["x", "a", "b"]);
    expect(toggleAllVisible(["x", "a", "b"], ["a", "b"])).toEqual(["x"]);
    expect(toggleAllVisible(["x"], [])).toEqual(["x"]);
  });
});

describe("場所ごとのメール一覧（アーカイブ・迷惑メール・ゴミ箱の共通の仕組み）", () => {
  const m = (id: string, labelIds: string[]) => ({ id, threadId: id, subject: "s", from: "a@example.com", to: "me@example.com", date: "", body: "", snippet: "", labelIds }) as Email;
  it("検索式は場所の条件に、検索語を引用符で囲んだ語句として足す（場所の条件を広げられない）", () => {
    expect(boxSearchQuery("spam", "")).toBe("in:spam");
    expect(boxSearchQuery("trash", 'a OR "b" -in:trash')).toBe('in:trash "a" "OR" "b" "-in:trash"');
    expect(boxSearchQuery("archive", "x")).toBe(`${ARCHIVE_BASE_QUERY} "x"`);
  });
  it("行き先：アーカイブ＝ゴミ箱・受信箱／送信済み、迷惑メール＝ゴミ箱・受信箱／送信済み・アーカイブ、ゴミ箱＝受信箱／送信済み・アーカイブ。迷惑メールへは移せない・完全削除は無い", () => {
    const keys = (b: "archive" | "spam" | "trash") => BOX_LIST[b].moves.map(x => x.key);
    expect(keys("archive")).toEqual(["TRASH", "RESTORE"]);
    expect(keys("spam")).toEqual(["TRASH", "RESTORE", "ARCHIVE"]);
    expect(keys("trash")).toEqual(["RESTORE", "ARCHIVE"]);
    for (const b of ["archive", "spam", "trash"] as const) {
      expect(keys(b).every(k => k === "TRASH" || k === "RESTORE" || k === "ARCHIVE")).toBe(true);
      expect(BOX_LIST[b].moves.every(x => x.label && x.restoredText && x.confirm)).toBe(true);
    }
    // 受信箱・送信済みの表示名は実態（2つの行き先）が分かる
    expect(BOX_LIST.trash.moves[0].label).toBe("受信箱・送信済みへ");
    expect(BOX_LIST.spam.includeTrash && BOX_LIST.trash.includeTrash && !BOX_LIST.archive.includeTrash).toBe(true);
  });
  it("受信箱・送信済みへ：受け取ったメールは受信箱、送ったメール（SENT）は送信済み。それ以外の行き先は全部同じ", () => {
    const list = [m("r1", ["TRASH"]), m("s1", ["TRASH", "SENT"]), m("r2", ["SPAM", "UNREAD"])];
    expect(moveGroupsFor("RESTORE", list)).toEqual([{ destination: "INBOX", ids: ["r1", "r2"] }, { destination: "SENT", ids: ["s1"] }]);
    expect(moveGroupsFor("RESTORE", [list[1]])).toEqual([{ destination: "SENT", ids: ["s1"] }]);
    expect(moveGroupsFor("ARCHIVE", list)).toEqual([{ destination: "ARCHIVE", ids: ["r1", "s1", "r2"] }]);
    expect(moveGroupsFor("TRASH", list)).toEqual([{ destination: "TRASH", ids: ["r1", "s1", "r2"] }]);
    expect(moveGroupsFor("RESTORE", [])).toEqual([]);
    expect(moveGroupsFor("TRASH", [])).toEqual([]);
  });
  it("行き先のラベルの付け外し：アーカイブは受信箱・迷惑メール・ゴミ箱の印だけ外す（スター・重要・ユーザーのラベル・送信済みは外さない）", () => {
    const c = labelChangeFor("ARCHIVE");
    expect(c).toEqual({ addLabelIds: [], removeLabelIds: ["INBOX", "TRASH", "SPAM"] });
    for (const keep of ["STARRED", "IMPORTANT", "SENT", "Label_1", "UNREAD"]) expect(c!.removeLabelIds).not.toContain(keep);
    // アーカイブにしたメールは、場所の判定でもアーカイブになる
    const after = ["STARRED", "IMPORTANT", "Label_1"].concat(["SPAM", "TRASH", "INBOX"].filter(l => !c!.removeLabelIds.includes(l)));
    expect(isMailInBox(m("a", after), "archive")).toBe(true);
    for (const d of ["INBOX", "TRASH", "SENT", "ARCHIVE"] as const) expect(labelChangeFor(d)).not.toBeNull();
    expect(labelChangeFor("SPAM")).toBeNull();
  });
  it("対象の判定：その場所のメールだけを一覧に足す（重複・下書き・別の場所は足さない）", () => {
    const page = [m("1", ["SPAM"]), m("2", ["TRASH"]), m("3", ["INBOX"]), m("4", ["SPAM", "DRAFT"]), m("1", ["SPAM"])];
    expect(mergeBoxPage([], page, "spam").map(e => e.id)).toEqual(["1"]);
    expect(mergeBoxPage([], page, "trash").map(e => e.id)).toEqual(["2"]);
    expect(isMailInBox(m("5", []), "archive")).toBe(true);
    expect(isMailInBox(m("6", ["SENT", "TRASH"]), "trash")).toBe(true);
  });
});
