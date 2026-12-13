import { describe, it, expect } from "vitest";
import { chatArchiveQuery, needsVerification, belongsToArchivedChat, isChatArchiveRule, archivedRoomsOf, archivedRoomsFromFilters,
  EMPTY_CHAT_MOVE_RESULT, addChatMoveResult, chatMoveResultToast, MAX_CHAT_ARCHIVE_IDS } from "./chatArchive";
import { buildOwnAddressBook } from "./ownAddresses";
import { asLocalKey, encodeRoomKey, type RoomKeyStr } from "./roomKey";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";

const ME = "me@example.com";
// 受信でも自分のアドレスになる sendAs（主アドレスのプラスエイリアス。receivingAddresses）
const SALES = "me+sales@example.com";
const mk = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "件名", from: "a@example.com", to: ME, date: "2026-01-02T00:00:00.000Z", body: "", snippet: "", labelIds: ["INBOX"], ...o });

describe("chatArchiveQuery", () => {
  it("アーカイブは受信箱、解除は受信箱でも送信済みでもないメールを、相手（グループはメンバー全員）で探す", () => {
    expect(chatArchiveQuery({ kind: "personal", partner: "A@example.com", ownAddress: ME }, "archive")).toBe("in:inbox from:a@example.com");
    expect(chatArchiveQuery({ kind: "personal", partner: "a@example.com", ownAddress: ME }, "unarchive")).toBe("-in:inbox -in:sent from:a@example.com");
    expect(chatArchiveQuery({ kind: "group", members: ["a@example.com", "b@example.com"], ownAddress: ME }, "archive"))
      .toBe("in:inbox (from:a@example.com OR to:a@example.com OR cc:a@example.com) (from:b@example.com OR to:b@example.com OR cc:b@example.com)");
  });
  it("検索式を壊すアドレス（空白・引用符・括弧）や、アドレスでないものは検索しない", () => {
    expect(chatArchiveQuery({ kind: "personal", partner: "a b@example.com", ownAddress: ME }, "archive")).toBeNull();
    expect(chatArchiveQuery({ kind: "personal", partner: "田中", ownAddress: ME }, "archive")).toBeNull();
    expect(chatArchiveQuery({ kind: "group", members: ["a@example.com", "x\")@example.com"], ownAddress: ME }, "archive")).toBeNull();
    expect(chatArchiveQuery({ kind: "group", members: [], ownAddress: ME }, "archive")).toBeNull();
  });
});

describe("belongsToArchivedChat", () => {
  const book = buildOwnAddressBook(ME, [{ sendAsEmail: SALES, canSend: true }], []);
  it("詳細を取って確かめるのは、グループと、自分のアドレスが2つ以上あるアカウントの個人チャット", () => {
    const single = buildOwnAddressBook(ME, null, []);
    expect(needsVerification({ kind: "personal", partner: "a@example.com", ownAddress: ME }, single)).toBe(false);
    expect(needsVerification({ kind: "personal", partner: "a@example.com", ownAddress: ME }, book)).toBe(true);
    expect(needsVerification({ kind: "group", members: ["a@example.com", "b@example.com"], ownAddress: ME }, single)).toBe(true);
  });
  it("個人：その相手から届いたメール（Reply-To を優先）で、そのチャットの自分のアドレスに届いたものだけ", () => {
    const spec = { kind: "personal" as const, partner: "a@example.com", ownAddress: ME };
    expect(belongsToArchivedChat(mk({ id: "1" }), spec, ME, book)).toBe(true);
    expect(belongsToArchivedChat(mk({ id: "2", from: "受付 <form@example.com>", replyTo: "a@example.com" }), spec, ME, book)).toBe(true);
    expect(belongsToArchivedChat(mk({ id: "3", from: "b@example.com" }), spec, ME, book)).toBe(false);
    // 別の自分のアドレスに届いたものは、そちらのチャットのもの
    expect(belongsToArchivedChat(mk({ id: "4", to: SALES }), spec, ME, book)).toBe(false);
    // sendAs でもプラスエイリアスでない別名（連携アカウントなど）あては、このアカウントの受信箱では主アドレスのチャットのもの
    const linked = buildOwnAddressBook(ME, [{ sendAsEmail: "sales@example.com", canSend: true }], []);
    expect(belongsToArchivedChat(mk({ id: "6", to: "sales@example.com" }), spec, ME, linked)).toBe(true);
    // 自分が送ったメールは動かさない（受信箱にないため）
    expect(belongsToArchivedChat(mk({ id: "5", from: ME, to: "a@example.com" }), spec, ME, book)).toBe(false);
  });
  it("グループ：参加者の組み合わせがメンバーとちょうど同じもの（多い・少ない・Bcc で受け取ったものは除く）", () => {
    const spec = { kind: "group" as const, members: ["b@example.com", "a@example.com"], ownAddress: ME };
    expect(belongsToArchivedChat(mk({ id: "1", cc: "b@example.com", to: ME }), spec, ME, book)).toBe(true);
    expect(belongsToArchivedChat(mk({ id: "2", to: `${ME}, b@example.com, c@example.com` }), spec, ME, book)).toBe(false);
    expect(belongsToArchivedChat(mk({ id: "3" }), spec, ME, book)).toBe(false);
    expect(belongsToArchivedChat(mk({ id: "4", to: "b@example.com" }), spec, ME, book)).toBe(false);
  });
  it("グループ：メンバーに sendAs に入っている別アカウントのアドレスがあっても、そのアドレスを参加者に数える（2026-12-11 本番：連携アカウント同士の相互の sendAs）", () => {
    const OTHER = "family@example.net";
    const linked = buildOwnAddressBook(ME, [{ sendAsEmail: OTHER, canSend: true }], []);
    const spec = { kind: "group" as const, members: [OTHER, "b@example.com"], ownAddress: ME };
    expect(belongsToArchivedChat(mk({ id: "1", from: "b@example.com", to: ME, cc: OTHER }), spec, ME, linked)).toBe(true);
    expect(belongsToArchivedChat(mk({ id: "2", from: "b@example.com", to: ME }), spec, ME, linked)).toBe(false);
  });
});

describe("継続ルール", () => {
  const room = encodeRoomKey(ME, asLocalKey("田中"));
  const rule = encodeRoomKey(ME, asLocalKey("filter:archive-1"));
  const configs = {
    [rule]: { customName: "田中", filterAction: "archive", filterContinuous: true, filterArchiveRoom: asLocalKey("田中") },
    [encodeRoomKey(ME, asLocalKey("filter:2"))]: { filterAction: "archive", filterContinuous: true, filterCriteria: { accountEmail: ME } },
  } as Record<RoomKeyStr, ChatConfig>;
  it("filterArchiveRoom のある継続のアーカイブだけが、チャットのアーカイブのルール", () => {
    expect(isChatArchiveRule(configs[rule])).toBe(true);
    expect(isChatArchiveRule({ filterAction: "archive", filterContinuous: false, filterArchiveRoom: asLocalKey("田中") })).toBe(false);
    expect(isChatArchiveRule(undefined)).toBe(false);
  });
  it("アーカイブしているチャット（同じアカウントの複合キー）からルールの行を引ける", () => {
    const map = archivedRoomsOf(configs);
    expect([...map.entries()]).toEqual([[room, { kind: "legacy", ruleKey: rule }]]);
  });
});

describe("Gmail のチャットのアーカイブのフィルター → アーカイブしているチャット", () => {
  const OTHER_ACC = "work@example.com";
  const r1 = encodeRoomKey(ME, asLocalKey("a@example.com"));
  const r2 = encodeRoomKey(ME, asLocalKey("auto:b@example.com,c@example.com"));
  const r3 = encodeRoomKey(ME, asLocalKey("a@example.com"), SALES);
  const r4 = encodeRoomKey(OTHER_ACC, asLocalKey("a@example.com"));
  const r5 = encodeRoomKey(ME, asLocalKey("d@example.com"));
  const addrs: Record<string, string[]> = { [r1]: ["a@example.com"], [r2]: ["c@example.com", "b@example.com"], [r3]: ["a@example.com"], [r4]: ["a@example.com"], [r5]: [] };
  const of = (r: RoomKeyStr) => addrs[r] || [];
  it("個人は相手のアドレス、グループは参加者の組が同じチャット。同じアカウントだけ。自分のアドレスの無いフィルターはどの自分のアドレスのチャットにも当たる", () => {
    const map = archivedRoomsFromFilters([r1, r2, r3, r4, r5], [
      { account: ME, filterId: "f1", addresses: ["A@example.com"], ownAddress: null },
      { account: ME, filterId: "f2", addresses: ["b@example.com", "c@example.com"], ownAddress: null },
    ], of);
    expect([...map.keys()].sort()).toEqual([r1, r2, r3].sort());
    expect(map.get(r2)).toMatchObject({ kind: "gmail", filterId: "f2" });
  });
  it("自分のアドレスのあるフィルターは、そのアドレスのチャットだけ", () => {
    const map = archivedRoomsFromFilters([r1, r3], [{ account: ME, filterId: "f3", addresses: ["a@example.com"], ownAddress: SALES }], of);
    expect([...map.keys()]).toEqual([r3]);
  });
  it("フィルターが無ければ空。壊れたキーは飛ばす", () => {
    expect(archivedRoomsFromFilters([r1], [], of).size).toBe(0);
    expect(archivedRoomsFromFilters(["broken" as RoomKeyStr], [{ account: ME, filterId: "f", addresses: ["a@example.com"], ownAddress: null }], of).size).toBe(0);
  });
});

describe("chatMoveResultToast（チャットのアーカイブ・解除の結果を1つのトーストで伝える）", () => {
  const r = (o: Partial<typeof EMPTY_CHAT_MOVE_RESULT>) => ({ ...EMPTY_CHAT_MOVE_RESULT, ...o });

  // 本番テスト第2巡の再現：画面のメール1通と、読み込んでいないメール0通がすべてアーカイブできたときは、成功だけを伝える
  it("すべて動かせたら成功だけ（失敗のトーストは出さない）", () => {
    const local = r({ moved: 1 });
    const rest = r({ moved: 0 });
    const t = chatMoveResultToast("archive", addChatMoveResult(local, rest));
    expect(t.kind).toBe("info");
    expect(t.message).toContain("1件のメールをアーカイブしました");
  });

  it("対象が0件でも失敗にしない", () => {
    expect(chatMoveResultToast("archive", r({})).kind).toBe("info");
    expect(chatMoveResultToast("unarchive", r({})).message).toContain("0件のメールを受信箱に戻しました");
  });

  it("Gmail が受け付けなかった数と、動かせた数を出す", () => {
    const t = chatMoveResultToast("archive", r({ moved: 2, failed: 1 }));
    expect(t.kind).toBe("error");
    expect(t.message).toContain("1件のメールを Gmail でアーカイブできませんでした");
    expect(t.message).toContain("再読み込みすると受信箱に戻ります");
    expect(t.message).toContain("2件はアーカイブしました");
    expect(t.message).toContain("純正 Gmail");
  });

  it("探せなかった・途中で失敗したことを分けて伝える", () => {
    const listed = chatMoveResultToast("archive", r({ listFailed: true }));
    expect(listed.kind).toBe("error");
    expect(listed.message).toContain("読み込んでいないメールを Gmail で探せなかった");
    expect(listed.message).not.toContain("件はアーカイブしました");
    const errored = chatMoveResultToast("unarchive", r({ errored: true, moved: 3 }));
    expect(errored.message).toContain("途中で失敗したため、受信箱に戻せていないメールがあります");
    expect(errored.message).toContain("3件は受信箱に戻しました");
  });

  it("上限で打ち切ったときは続きの案内（失敗があればそちらを優先）", () => {
    expect(chatMoveResultToast("archive", r({ moved: MAX_CHAT_ARCHIVE_IDS, truncated: true })).message).toContain(`${MAX_CHAT_ARCHIVE_IDS}件ずつアーカイブしています`);
    expect(chatMoveResultToast("unarchive", r({ moved: MAX_CHAT_ARCHIVE_IDS, truncated: true })).message).toContain(`${MAX_CHAT_ARCHIVE_IDS}件だけ受信箱に戻しました`);
    expect(chatMoveResultToast("archive", r({ failed: 1, truncated: true })).kind).toBe("error");
  });

  it("複数のチャットの結果を足し合わせる", () => {
    expect(addChatMoveResult(r({ moved: 1, failed: 2, truncated: true }), r({ moved: 3, listFailed: true }))).toEqual({ moved: 4, failed: 2, listFailed: true, errored: false, truncated: true });
  });
});
