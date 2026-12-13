import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { EMPTY_ADVANCED, hasAdvanced, emailMatchesAdvanced, advancedNeedsContent, emailsNeedingBodyForAdvanced, sanitizeAdvanced, summarizeAdvanced } from "./advancedConditions";
import { sanitizeCustomTabs, addCustomTab, updateCustomTab, emailMatchesTab, customTabName } from "./customTabs";

const ME = "me@example.com", B = "b@example.com";
const mail = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "件名", from: "田中 <tanaka@example.com>", to: ME, date: "2026-12-01T03:00:00.000Z", body: "本文", snippet: "", labelIds: ["INBOX"], accountId: ME, ...o });

describe("詳細条件の判定（以前の独自フィルターの条件を検索・タブで使う）", () => {
  it("条件が無ければすべて一致", () => {
    expect(hasAdvanced(EMPTY_ADVANCED)).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "1" }), EMPTY_ADVANCED, ME)).toBe(true);
  });
  it("方向・相手の名前／アドレス・件名・本文・期間・添付・返信・転送・形式・未読を AND、条件セットどうしは OR", () => {
    const c = { conditionSets: [
      { direction: "received" as const, textRules: [{ field: "recipientName" as const, mode: "contains" as const, keyword: "田中" }, { field: "body" as const, mode: "not_contains" as const, keyword: "広告" }], dateRange: { from: "2026-12-01", to: "2026-12-31" }, hasAttachment: true, isUnread: true },
      { direction: "sent" as const, format: "html" as const },
    ] };
    const att = [{ filename: "a.pdf", mimeType: "application/pdf", size: 1, attachmentId: "x" }];
    expect(emailMatchesAdvanced(mail({ id: "1", attachments: att, labelIds: ["INBOX", "UNREAD"] }), c, ME)).toBe(true);
    expect(emailMatchesAdvanced(mail({ id: "2", attachments: att, labelIds: ["INBOX"] }), c, ME)).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "3", attachments: att, labelIds: ["INBOX", "UNREAD"], body: "広告です" }), c, ME)).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "4", attachments: att, labelIds: ["INBOX", "UNREAD"], date: "2026-11-30T10:00:00.000Z" }), c, ME)).toBe(false);
    // 2つ目のセット（送信・HTML）に一致
    expect(emailMatchesAdvanced(mail({ id: "5", from: ME, isMe: true, hasHtml: true, labelIds: ["SENT"] }), c, ME)).toBe(true);
    expect(emailMatchesAdvanced(mail({ id: "6", isReply: undefined, replyToId: "r" } as Partial<Email> & { id: string }), { conditionSets: [{ isReply: true }] }, ME)).toBe(true);
    expect(emailMatchesAdvanced(mail({ id: "7", isForward: true }), { conditionSets: [{ isForward: false }] }, ME)).toBe(false);
  });
  it("場所・受け取ったアドレス。ほかのアカウントのメールは、そのアカウントの条件として見る", () => {
    const c = { conditionSets: [], boxes: ["archive" as const], ownAddresses: ["me+shop@example.com"] };
    expect(emailMatchesAdvanced(mail({ id: "1", labelIds: [] }), c, ME, { ownAddress: "me+shop@example.com" })).toBe(true);
    expect(emailMatchesAdvanced(mail({ id: "2", labelIds: ["INBOX"] }), c, ME, { ownAddress: "me+shop@example.com" })).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "3", labelIds: [] }), c, ME, { ownAddress: ME })).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "4", labelIds: [], accountId: B }), { conditionSets: [], boxes: ["archive"] }, ME)).toBe(true);
  });
  it("本文が要る条件は、本文を取っていないメールに一致させず、取るメールを新しい順に上限まで選ぶ", () => {
    const c = { conditionSets: [{ textRules: [{ field: "body" as const, mode: "contains" as const, keyword: "本文" }] }] };
    expect(advancedNeedsContent(c)).toBe(true);
    expect(advancedNeedsContent({ conditionSets: [{ textRules: [{ field: "subject", mode: "contains", keyword: "x" }] }] })).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "1", partial: true }), c, ME)).toBe(false);
    const list = [mail({ id: "a", partial: true, date: "2026-12-01T00:00:00Z" }), mail({ id: "b", partial: true, date: "2026-12-03T00:00:00Z" }), mail({ id: "c" }), mail({ id: "fake-d", partial: true })];
    expect(emailsNeedingBodyForAdvanced(c, list, 1).map(e => e.id)).toEqual(["b"]);
    expect(emailsNeedingBodyForAdvanced({ conditionSets: [{ isUnread: true }] }, list, 5)).toEqual([]);
  });
  it("値を整える：壊れた条件・知らない場所・アドレスでないものは捨て、上限を置く", () => {
    const c = sanitizeAdvanced({ conditionSets: [{ direction: "x" }, { isUnread: true }, ...Array.from({ length: 20 }, () => ({ hasAttachment: true }))], boxes: ["inbox", "nope", "inbox"], ownAddresses: ["Me@Example.com", "名前", 3] });
    expect(c.conditionSets[0]).toEqual({ isUnread: true });
    expect(c.conditionSets.length).toBeLessThanOrEqual(10);
    expect(c.boxes).toEqual(["inbox"]);
    expect(c.ownAddresses).toEqual(["me@example.com"]);
    expect(sanitizeAdvanced(null)).toEqual({ conditionSets: [] });
    expect(summarizeAdvanced({ conditionSets: [{ isUnread: true }], boxes: ["inbox"] })).toBe("未読、場所: 受信箱");
  });
});

describe("タブの条件の移行（以前に保存したタブも読める）", () => {
  it("条件セットだけの以前のタブ（Gmail の条件の範囲で保存したもの）はそのまま読み、場所・受け取ったアドレスは問わない", () => {
    const old = [{ id: "abcd1234", conditionSets: [{ textRules: [{ field: "from", mode: "contains", keyword: "shop" }], hasAttachment: true }] }];
    const tabs = sanitizeCustomTabs(old);
    expect(tabs).toEqual(old);
    expect(emailMatchesTab(mail({ id: "1", from: "shop@example.com", attachments: [{ filename: "a", mimeType: "x", size: 1, attachmentId: "a" }] }), tabs[0], ME)).toBe(true);
  });
  it("詳細条件（方向・期間・場所・受け取ったアドレス）を保存・読み戻せる。条件セットが無くても場所だけのタブを作れる", () => {
    const added = addCustomTab([], { conditionSets: [{ direction: "sent", dateRange: { from: "2026-01-01" } }], boxes: ["archive"], ownAddresses: ["me+a@example.com"] }, "tab00001")!;
    expect(sanitizeCustomTabs(JSON.parse(JSON.stringify(added)))).toEqual(added);
    const onlyBox = addCustomTab([], { conditionSets: [], boxes: ["archive"] }, "tab00002")!;
    expect(onlyBox[0]).toEqual({ id: "tab00002", conditionSets: [], boxes: ["archive"] });
    expect(customTabName(onlyBox[0])).toBe("アーカイブ");
    expect(addCustomTab([], { conditionSets: [] }, "tab00003")).toBeNull();
    // 以前の呼び方（条件セットの配列）も受け取る
    expect(updateCustomTab(added, "tab00001", [{ isUnread: true }])).toEqual([{ id: "tab00001", conditionSets: [{ isUnread: true }] }]);
  });
});
