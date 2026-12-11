import { describe, it, expect } from "vitest";
import { chatArchiveQuery, needsVerification, belongsToArchivedChat, isChatArchiveRule, archivedRoomsOf, newArchiveTargets } from "./chatArchive";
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
    expect([...map.entries()]).toEqual([[room, rule]]);
  });
  it("新しく届いたメールに当てる対象は、最後に当てた時刻より新しい受信箱のメールだけ", () => {
    const cutoff = new Date("2026-01-01T12:00:00.000Z").getTime();
    expect(newArchiveTargets([
      mk({ id: "new" }),
      mk({ id: "old", date: "2026-01-01T00:00:00.000Z" }),
      mk({ id: "archived", labelIds: [] }),
      mk({ id: "sent", labelIds: ["SENT"] }),
      mk({ id: "fake-1" }),
    ], cutoff)).toEqual(["new"]);
  });
});
