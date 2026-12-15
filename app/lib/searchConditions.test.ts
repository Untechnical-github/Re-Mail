import { describe, it, expect, vi, afterEach } from "vitest";
import type { Email } from "../types/email";
import { messageMatchesFilter, datePresetRange, attachmentKindOf, otherParticipantCount, setNeedsHeaderInfo, criteriaNeedsContent, normalizeDomain, type ConditionSet } from "./filterMatch";
import { searchAdvanced, sanitizeConditionSet, emailsNeedingBodyForAdvanced, cleanConditionSet, matchesBoxes, sameBoxes, summarizeAdvanced } from "./advancedConditions";
import { searchAddressOptions, accountsForAddresses, matchesSelectedAddress } from "./searchMarks";
import { unsupportedConditions } from "./gmailFilters";
import { hasCalendarPart, parseMessageLite, hasHttpAnchor, containsUrl } from "./messageParse";
import { toBodyEntry, readBodyEntry } from "./mailBodyCache";
import { toCachedEmail } from "./mailListCache";

const ME = "me@example.com", B = "b@example.com";
const mail = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "s", from: "a@example.com", to: ME, date: "2026-12-10T03:00:00.000Z", body: "", snippet: "", labelIds: ["INBOX"], accountId: ME, ...o });
const match = (e: Email, set: ConditionSet, own?: { mine?: string[]; isOwn?: boolean; now?: number }) => messageMatchesFilter(e, { accountEmail: e.accountId || ME, conditionSets: [set] }, ME, own);

afterEach(() => vi.useRealTimers());

describe("新しい詳細条件の判定", () => {
  it("宛先の役割：受信は自分がいた欄（To/Cc。どちらにも無ければ Bcc）、送信はその欄に相手がいるか", () => {
    expect(match(mail({ id: "1", to: ME }), { recipientRole: "to" })).toBe(true);
    expect(match(mail({ id: "2", to: "x@example.com", cc: "Me <me@example.com>" }), { recipientRole: "cc" })).toBe(true);
    expect(match(mail({ id: "3", to: "list@example.com" }), { recipientRole: "bcc" })).toBe(true);
    expect(match(mail({ id: "4", to: "x@example.com", cc: "Me <me+a@example.com>" }), { recipientRole: "cc" }, { mine: ["me+a@example.com"] })).toBe(true);
    const sent = mail({ id: "5", from: ME, to: "x@example.com", bcc: "y@example.com", labelIds: ["SENT"] });
    expect(match(sent, { recipientRole: "bcc" }, { isOwn: true })).toBe(true);
    expect(match(sent, { recipientRole: "cc" }, { isOwn: true })).toBe(false);
  });
  it("相対の期間（今日・直近7日など）と日付の範囲。両方あれば両方", () => {
    const now = new Date(2026, 11, 10, 12).getTime();
    expect(match(mail({ id: "1", date: new Date(2026, 11, 10, 1).toISOString() }), { datePreset: "today" }, { now })).toBe(true);
    expect(match(mail({ id: "2", date: new Date(2026, 11, 9, 23).toISOString() }), { datePreset: "today" }, { now })).toBe(false);
    expect(match(mail({ id: "3", date: new Date(2026, 11, 4, 0, 5).toISOString() }), { datePreset: "7d" }, { now })).toBe(true);
    expect(match(mail({ id: "4", date: new Date(2026, 11, 3, 23).toISOString() }), { datePreset: "7d" }, { now })).toBe(false);
    // 2026-12-10 は木曜。今週は月曜（12/7）から
    expect(datePresetRange("thisWeek", now).start).toBe(new Date(2026, 11, 7).getTime());
    expect(match(mail({ id: "5", date: new Date(2026, 11, 8).toISOString() }), { datePreset: "thisMonth", dateRange: { to: "2026-12-07" } }, { now })).toBe(false);
  });
  it("添付の種類・ファイル名（本文を取ったメールだけ）。招待は text/calendar のパートでも", () => {
    const att = (filename: string, mimeType = "application/octet-stream") => ({ filename, mimeType, size: 1, attachmentId: "x" });
    expect(attachmentKindOf(att("見積.PDF"))).toBe("pdf");
    expect(attachmentKindOf(att("a", "image/png"))).toBe("image");
    expect(attachmentKindOf(att("data.xlsx"))).toBe("spreadsheet");
    expect(match(mail({ id: "1", attachments: [att("請求書_12月.pdf")] }), { attachmentType: "pdf", attachmentName: "請求" })).toBe(true);
    expect(match(mail({ id: "2", attachments: [att("請求書.zip")] }), { attachmentType: "pdf" })).toBe(false);
    expect(match(mail({ id: "3", attachments: [att("請求書.pdf")], partial: true }), { attachmentName: ".pdf" })).toBe(false);
    expect(match(mail({ id: "4", attachments: [], hasCalendar: true }), { isCalendarInvite: true })).toBe(true);
    expect(match(mail({ id: "5", attachments: [att("invite.ics")] }), { attachmentType: "calendar" })).toBe(true);
    expect(match(mail({ id: "6", attachments: [] }), { isCalendarInvite: false })).toBe(true);
    expect(criteriaNeedsContent({ conditionSets: [{ isCalendarInvite: true }] })).toBe(true);
    expect(hasCalendarPart({ mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain" }, { mimeType: "text/calendar" }] })).toBe(true);
  });
  it("サイズ・メーリングリストは、分からない（古いキャッシュの）メールに一致させず、取り直す対象にする", () => {
    expect(match(mail({ id: "1", sizeEstimate: 3_000_000 }), { size: { comparison: "larger", bytes: 2_000_000 } })).toBe(true);
    expect(match(mail({ id: "2", sizeEstimate: 1_000 }), { size: { comparison: "larger", bytes: 2_000_000 } })).toBe(false);
    expect(match(mail({ id: "3" }), { size: { comparison: "smaller", bytes: 2_000_000 } })).toBe(false);
    expect(match(mail({ id: "4", listId: "<news.example.com>" }), { isMailingList: true })).toBe(true);
    expect(match(mail({ id: "5", listId: "" }), { isMailingList: false })).toBe(true);
    expect(match(mail({ id: "6" }), { isMailingList: false })).toBe(false);
    expect(setNeedsHeaderInfo({ isMailingList: true }, mail({ id: "7" }))).toBe(true);
    const list = [mail({ id: "a" }), mail({ id: "b", listId: "" })];
    expect(emailsNeedingBodyForAdvanced({ conditionSets: [{ isMailingList: true }] }, list, 5).map(e => e.id)).toEqual(["a"]);
    // 軽い取得（metadata）で List-Id と大きさが分かる
    const lite = parseMessageLite({ id: "m", threadId: "t", sizeEstimate: 1234, payload: { headers: [{ name: "List-Id", value: "<x.example.com>" }] } });
    expect(lite.sizeEstimate).toBe(1234);
    expect(lite.listId).toBe("<x.example.com>");
    expect(parseMessageLite({ id: "m", threadId: "t", payload: { headers: [] } }).listId).toBe("");
  });
  it("スター付き・重要・グループ宛て（自分を除く参加者が2人以上）", () => {
    expect(match(mail({ id: "1", labelIds: ["INBOX", "STARRED", "IMPORTANT"] }), { isStarred: true, isImportant: true })).toBe(true);
    expect(match(mail({ id: "2", labelIds: ["INBOX"] }), { isStarred: true })).toBe(false);
    const g = mail({ id: "3", from: "a@example.com", to: `${ME}, c@example.com` });
    expect(otherParticipantCount(g, [ME], false)).toBe(2);
    expect(match(g, { isGroup: true })).toBe(true);
    expect(match(mail({ id: "4" }), { isGroup: false })).toBe(true);
  });
  it("値を整える：新しい条件も保存・読み戻せ、壊れた値は捨てる。Gmail のフィルターでは使えない", () => {
    const set: ConditionSet = { recipientRole: "cc", datePreset: "7d", attachmentType: "pdf", attachmentName: "請求", size: { comparison: "larger", bytes: 1024 }, isStarred: true, isImportant: false, isGroup: true, isMailingList: false, isCalendarInvite: true };
    expect(sanitizeConditionSet(JSON.parse(JSON.stringify(set)))).toEqual(set);
    expect(sanitizeConditionSet({ recipientRole: "x", datePreset: "y", attachmentType: "z", size: { comparison: "larger", bytes: -1 } })).toBeNull();
    expect(unsupportedConditions({ isStarred: true })).toContain("検索・タブだけの条件");
  });
});

describe("検索では OR を使わない（条件セット1つだけ）", () => {
  it("2つ目以降の条件セットは捨て、入力中の空の語は落として当てる", () => {
    expect(searchAdvanced({ conditionSets: [{ isUnread: true }, { isStarred: true }] }).conditionSets).toEqual([{ isUnread: true }]);
    expect(searchAdvanced({ conditionSets: [{ textRules: [{ field: "subject", mode: "contains", keyword: "" }] }] }).conditionSets).toEqual([]);
    expect(cleanConditionSet({ attachmentName: " ", dateRange: {} })).toBeNull();
  });
});

describe("検索のアドレスの選択とアカウント", () => {
  const book: Record<string, string[]> = { [ME]: [ME, "me+shop@example.com"], [B]: ["B@Example.com", "info@example.com"] };
  const opts = searchAddressOptions([ME, B], a => book[a] || []);
  it("自分のアドレスをアカウントをまたいで重ならずに並べる（主アドレス・sendAs・受信専用）", () => {
    expect(opts).toEqual([
      { address: ME, account: ME }, { address: "me+shop@example.com", account: ME },
      { address: B, account: B }, { address: "info@example.com", account: B },
    ]);
  });
  it("選んだアドレスのアカウントだけを探す。選ばなければすべて", () => {
    expect(accountsForAddresses([], opts, [ME, B])).toEqual([ME, B]);
    expect(accountsForAddresses(["info@example.com"], opts, [ME, B])).toEqual([B]);
    expect(accountsForAddresses(["me+shop@example.com", B], opts, [ME, B])).toEqual([ME, B]);
    expect(accountsForAddresses(["gone@example.com"], opts, [ME, B])).toEqual([]);
  });
  it("メールの自分のアドレスが選んだどれかか（選ばなければ常に合う）", () => {
    expect(matchesSelectedAddress("Me+Shop@example.com", ["me+shop@example.com"])).toBe(true);
    expect(matchesSelectedAddress(ME, ["me+shop@example.com"])).toBe(false);
    expect(matchesSelectedAddress(undefined, [])).toBe(true);
  });
});

describe("カテゴリ・リンク・差出人のドメイン・場所", () => {
  it("カテゴリは Gmail のラベル。メインは CATEGORY_PERSONAL か、どのカテゴリも無い受け取ったメール", () => {
    expect(match(mail({ id: "1", labelIds: ["INBOX", "CATEGORY_PROMOTIONS"] }), { category: "promotions" })).toBe(true);
    expect(match(mail({ id: "2", labelIds: ["INBOX", "CATEGORY_SOCIAL"] }), { category: "primary" })).toBe(false);
    expect(match(mail({ id: "3", labelIds: ["INBOX", "CATEGORY_PERSONAL"] }), { category: "primary" })).toBe(true);
    expect(match(mail({ id: "4", labelIds: ["INBOX"] }), { category: "primary" })).toBe(true);
    expect(match(mail({ id: "5", labelIds: ["SENT"] }), { category: "primary" }, { isOwn: true })).toBe(false);
    expect(match(mail({ id: "6", labelIds: ["CATEGORY_UPDATES"] }), { category: "forums" })).toBe(false);
  });
  it("リンク：本文を取ったメールだけで判定し、表示の文字が URL の <a> も本文の URL も数える", () => {
    expect(hasHttpAnchor('<p><A class="x" HREF="https://example.com/a">https://example.com/a</A></p>')).toBe(true);
    expect(hasHttpAnchor('<a href="mailto:a@example.com">a</a><abbr href="http://x">b</abbr>')).toBe(false);
    expect(hasHttpAnchor("<a ".repeat(50_000))).toBe(false);
    expect(containsUrl("詳しくはhttps://example.com を見てください")).toBe(true);
    expect(containsUrl("（www.example.com）")).toBe(true);
    expect(containsUrl("aaa@www.example.com と http:// だけ")).toBe(false);
    expect(match(mail({ id: "1", hasLink: true }), { hasLink: true })).toBe(true);
    expect(match(mail({ id: "2", hasLink: false, body: "x" }), { hasLink: false })).toBe(true);
    expect(match(mail({ id: "3", hasLink: true, partial: true }), { hasLink: true })).toBe(false);
    expect(match(mail({ id: "4", partial: true }), { hasLink: false })).toBe(false);
    expect(criteriaNeedsContent({ conditionSets: [{ hasLink: false }] })).toBe(true);
  });
  it("差出人のドメイン：アドレスのドメイン（サブドメインも）だけを見る。表示名や似たドメインには一致しない", () => {
    const from = (f: string) => mail({ id: f, from: f });
    expect(match(from("A <a@example.com>"), { fromDomain: "example.com" })).toBe(true);
    expect(match(from("a@mail.Example.com"), { fromDomain: "@EXAMPLE.com" })).toBe(true);
    expect(match(from("a@example.com.au"), { fromDomain: "example.com" })).toBe(false);
    expect(match(from("a@badexample.com"), { fromDomain: "example.com" })).toBe(false);
    expect(match(from('"@example.com" <a@other.test>'), { fromDomain: "example.com" })).toBe(false);
    expect(normalizeDomain(" info@Example.com ")).toBe("example.com");
    expect(normalizeDomain("@")).toBe("");
    expect(cleanConditionSet({ fromDomain: "@" })).toBeNull();
  });
  it("値を整える・タブに保存できる。Gmail のフィルターでは使えない", () => {
    const set: ConditionSet = { category: "social", hasLink: false, fromDomain: "example.com" };
    expect(sanitizeConditionSet({ ...set, fromDomain: "@Example.com" })).toEqual(set);
    expect(sanitizeConditionSet({ category: "x", fromDomain: "a b" })).toBeNull();
    expect(unsupportedConditions(set)).toContain("検索・タブだけの条件");
    expect(summarizeAdvanced({ conditionSets: [{ ...set, boxes: ["trash"] }] })).toBe("カテゴリ: ソーシャル、差出人のドメインが「example.com」、リンクなし、場所: ゴミ箱");
  });
  it("場所は何も選ばなければすべて", () => {
    expect(matchesBoxes("trash", [])).toBe(true);
    expect(matchesBoxes("trash", ["inbox"])).toBe(false);
    expect(sameBoxes(["inbox", "sent"], ["sent", "inbox"])).toBe(true);
    expect(sameBoxes(["inbox"], ["inbox", "sent"])).toBe(false);
  });
});

describe("端末のキャッシュに条件の判定に使う値を残す", () => {
  it("本文のキャッシュ：招待・リンク・大きさ・List-Id", () => {
    const entry = toBodyEntry(mail({ id: "a1", hasCalendar: true, hasLink: false, sizeEstimate: 10, listId: "" }), ME, ME, 1000)!;
    expect(readBodyEntry(JSON.parse(JSON.stringify(entry)), ME, ME, "a1", 1000)!.email).toMatchObject({ hasCalendar: true, hasLink: false, sizeEstimate: 10, listId: "" });
  });
  it("一覧のキャッシュ：大きさ・List-Id（無いと分かっている \"\" も）", () => {
    const c = toCachedEmail(mail({ id: "a1", sizeEstimate: 10, listId: "" }));
    expect(c).toMatchObject({ sizeEstimate: 10, listId: "" });
  });
});
