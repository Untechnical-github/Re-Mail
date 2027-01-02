import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { EMPTY_ADVANCED, hasAdvanced, emailMatchesAdvanced, advancedNeedsContent, emailsNeedingBodyForAdvanced, sanitizeAdvanced, summarizeAdvancedSet, sanitizeAdvancedSet, cleanConditionSet, type AdvancedCriteria } from "./advancedConditions";
import { messageMatchesFilter, type ConditionSet, type FindBarBoxKey, type OwnMatchContext } from "./filterMatch";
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
  it("場所・受け取ったアドレス（条件セットの中）。ほかのアカウントのメールは、そのアカウントの条件として見る", () => {
    const c = { conditionSets: [{ boxes: ["archive" as const], ownAddresses: ["me+shop@example.com"] }] };
    expect(emailMatchesAdvanced(mail({ id: "1", labelIds: [] }), c, ME, { ownAddress: "me+shop@example.com" })).toBe(true);
    expect(emailMatchesAdvanced(mail({ id: "2", labelIds: ["INBOX"] }), c, ME, { ownAddress: "me+shop@example.com" })).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "3", labelIds: [] }), c, ME, { ownAddress: ME })).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "4", labelIds: [], accountId: B }), { conditionSets: [{ boxes: ["archive"] }] }, ME)).toBe(true);
  });
  it("条件セットごとに違う場所・受け取ったアドレスを指定できる（OR）", () => {
    const c: AdvancedCriteria = { conditionSets: [
      { isUnread: true, boxes: ["inbox"] },
      { hasAttachment: false, boxes: ["sent"], ownAddresses: ["me+a@example.com"] },
    ] };
    // 1つ目：受信箱の未読
    expect(emailMatchesAdvanced(mail({ id: "1", labelIds: ["INBOX", "UNREAD"] }), c, ME)).toBe(true);
    // 受信箱の既読はどちらにも合わない
    expect(emailMatchesAdvanced(mail({ id: "2", labelIds: ["INBOX"] }), c, ME)).toBe(false);
    // 2つ目：送信済み・me+a で受け取り（送った）もの
    expect(emailMatchesAdvanced(mail({ id: "3", labelIds: ["SENT"], from: ME, isMe: true }), c, ME, { ownAddress: "me+a@example.com" })).toBe(true);
    expect(emailMatchesAdvanced(mail({ id: "4", labelIds: ["SENT"], from: ME, isMe: true }), c, ME, { ownAddress: ME })).toBe(false);
    // 送信済みの未読は、1つ目の場所（受信箱）に合わないので一致しない
    expect(emailMatchesAdvanced(mail({ id: "5", labelIds: ["SENT", "UNREAD"], from: ME, isMe: true }), c, ME, { ownAddress: ME })).toBe(false);
  });
  it("条件セットの場所・受け取ったアドレスを整える。空の場所は落とし、場所だけのセットも残す", () => {
    expect(sanitizeAdvancedSet({ boxes: ["inbox", "nope", "inbox"], ownAddresses: ["Me@Example.com", "名前", 3] })).toEqual({ boxes: ["inbox"], ownAddresses: ["me@example.com"] });
    expect(sanitizeAdvancedSet({ boxes: [], ownAddresses: [] })).toBeNull();
    expect(sanitizeAdvancedSet({ isUnread: true, boxes: "inbox" })).toEqual({ isUnread: true });
    expect(cleanConditionSet({ boxes: [], textRules: [{ field: "subject", mode: "contains", keyword: " " }] })).toBeNull();
    expect(cleanConditionSet({ boxes: ["trash"], ownAddresses: [] })).toEqual({ boxes: ["trash"] });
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
  it("値を整える：壊れた条件・知らない場所・アドレスでないものは捨て、上限を置く（以前の外の場所・アドレスは各セットへ）", () => {
    const c = sanitizeAdvanced({ conditionSets: [{ direction: "x" }, { isUnread: true }, ...Array.from({ length: 20 }, () => ({ hasAttachment: true }))], boxes: ["inbox", "nope", "inbox"], ownAddresses: ["Me@Example.com", "名前", 3] });
    expect(c.conditionSets[0]).toEqual({ boxes: ["inbox"], ownAddresses: ["me@example.com"], isUnread: true });
    expect(c.conditionSets.length).toBeLessThanOrEqual(10);
    expect(c.conditionSets.every(s => s.boxes?.join() === "inbox" && s.ownAddresses?.join() === "me@example.com")).toBe(true);
    expect(sanitizeAdvanced(null)).toEqual({ conditionSets: [] });
    expect(summarizeAdvancedSet({ isUnread: true, boxes: ["inbox"] })).toBe("未読、場所: 受信箱");
    expect(summarizeAdvancedSet({ isUnread: true, ownAddresses: ["me+a@example.com"] })).toBe("未読、受け取り: me+a@example.com");
  });
});

describe("タブの条件の移行（以前に保存したタブも読める）", () => {
  it("条件セットだけの以前のタブ（Gmail の条件の範囲で保存したもの）はそのまま読み、場所・受け取ったアドレスは問わない", () => {
    const old = [{ id: "abcd1234", conditionSets: [{ textRules: [{ field: "from", mode: "contains", keyword: "shop" }], hasAttachment: true }] }];
    const tabs = sanitizeCustomTabs(old);
    // 1つのテキスト条件は検索と同じキーワードに読み替える（2026-12-18）。差出人はキーワードの対象にないので条件のまま残す（2026-12-20）
    expect(tabs).toEqual([{ id: "abcd1234", conditionSets: [{ textRules: [{ field: "from", mode: "contains", keyword: "shop" }], hasAttachment: true }] }]);
    expect(emailMatchesTab(mail({ id: "1", from: "shop@example.com", attachments: [{ filename: "a", mimeType: "x", size: 1, attachmentId: "a" }] }), tabs[0], ME)).toBe(true);
  });
  it("保存済みタブに残る廃止したサイズ条件は無視する（ほかの条件は残し、サイズだけのタブは作らない）", () => {
    const tabs = sanitizeCustomTabs([
      { id: "size0001", conditionSets: [{ isUnread: true, size: { comparison: "larger", bytes: 1024 } }] },
      { id: "size0002", conditionSets: [{ size: { comparison: "smaller", bytes: 1024 } }] },
    ]);
    expect(tabs).toEqual([{ id: "size0001", conditionSets: [{ isUnread: true }] }]);
    expect(summarizeAdvancedSet({ isUnread: true, size: { comparison: "larger", bytes: 1024 } } as never)).toBe("未読");
    expect(cleanConditionSet({ size: { comparison: "larger", bytes: 1024 } } as never)).toBeNull();
  });
  it("詳細条件（方向・期間・場所・受け取ったアドレス）を保存・読み戻せる。場所だけの条件セットのタブを作れる", () => {
    const added = addCustomTab([], { conditionSets: [{ direction: "sent", dateRange: { from: "2026-01-01" }, boxes: ["archive"], ownAddresses: ["me+a@example.com"] }] }, "tab00001")!;
    expect(sanitizeCustomTabs(JSON.parse(JSON.stringify(added)))).toEqual(added);
    const onlyBox = addCustomTab([], { conditionSets: [{ boxes: ["archive"] }] }, "tab00002")!;
    expect(onlyBox[0]).toEqual({ id: "tab00002", conditionSets: [{ boxes: ["archive"] }] });
    expect(customTabName(onlyBox[0])).toBe("アーカイブ");
    expect(addCustomTab([], { conditionSets: [] }, "tab00003")).toBeNull();
    // 以前の呼び方（条件セットの配列）も受け取る
    expect(updateCustomTab(added, "tab00001", [{ isUnread: true }])).toEqual([{ id: "tab00001", conditionSets: [{ isUnread: true }] }]);
  });
});

// 以前の形（条件セットの外の場所・受け取ったアドレス）の判定。2026-12-15 より前の emailMatchesAdvanced と同じ（比べるため、ここに残す）
function oldMatches(email: Email, c: { conditionSets: ConditionSet[]; boxes?: FindBarBoxKey[]; ownAddresses?: string[] }, own?: OwnMatchContext): boolean {
  if (c.conditionSets.length === 0 && !c.boxes?.length && !c.ownAddresses?.length) return true;
  return messageMatchesFilter(email, { accountEmail: email.accountId || ME, conditionSets: c.conditionSets, ...(c.boxes?.length ? { boxes: c.boxes } : {}), ...(c.ownAddresses?.length ? { ownAddresses: c.ownAddresses } : {}) }, ME, own);
}

describe("保存済みタブの移行（条件セットの外の場所・受け取ったアドレス → 各条件セットの中）", () => {
  const att = [{ filename: "a.pdf", mimeType: "application/pdf", size: 1, attachmentId: "x" }];
  const emails: [Email, OwnMatchContext | undefined][] = [
    [mail({ id: "1", labelIds: ["INBOX", "UNREAD"] }), { ownAddress: "me+a@example.com" }],
    [mail({ id: "2", labelIds: ["INBOX"] }), { ownAddress: ME }],
    [mail({ id: "3", labelIds: [], attachments: att }), { ownAddress: "me+a@example.com" }],
    [mail({ id: "4", labelIds: ["SENT"], from: ME, isMe: true, attachments: att }), { ownAddress: ME }],
    [mail({ id: "5", labelIds: ["TRASH", "UNREAD"] }), { ownAddress: "me+a@example.com" }],
    [mail({ id: "6", labelIds: [], partial: true }), { ownAddress: "me+a@example.com" }],
    [mail({ id: "7", labelIds: ["INBOX", "UNREAD"], accountId: B }), { ownAddress: B }],
  ];
  const oldTabs = [
    { id: "old00001", conditionSets: [{ isUnread: true }, { hasAttachment: true }], boxes: ["inbox", "archive"], ownAddresses: ["me+a@example.com"] },
    { id: "old00002", conditionSets: [{ isUnread: true }], boxes: ["inbox"] },
    { id: "old00003", conditionSets: [], boxes: ["archive", "trash"] },
    { id: "old00004", conditionSets: [], ownAddresses: ["me+a@example.com"] },
    { id: "old00005", conditionSets: [{ textRules: [{ field: "body", mode: "contains", keyword: "本文" }] }, { isUnread: true }], boxes: ["archive", "inbox"] },
  ];
  it("引き継いだあとも、一致するメールは変わらない（場所・受け取ったアドレスだけのタブも）", () => {
    const tabs = sanitizeCustomTabs(oldTabs);
    expect(tabs.map(t => t.id)).toEqual(oldTabs.map(t => t.id));
    tabs.forEach((tab, i) => {
      const old = oldTabs[i] as Parameters<typeof oldMatches>[1];
      emails.forEach(([e, own]) => expect([tab.id, e.id, emailMatchesTab(e, tab, ME, own)]).toEqual([tab.id, e.id, oldMatches(e, old, own)]));
    });
  });
  it("新しい形で保存し、読み直しても同じ", () => {
    const tabs = sanitizeCustomTabs(oldTabs);
    expect(tabs[0]).toEqual({ id: "old00001", conditionSets: [
      { boxes: ["inbox", "archive"], ownAddresses: ["me+a@example.com"], isUnread: true },
      { boxes: ["inbox", "archive"], ownAddresses: ["me+a@example.com"], hasAttachment: true },
    ] });
    expect(tabs[2]).toEqual({ id: "old00003", conditionSets: [{ boxes: ["archive", "trash"] }] });
    expect(tabs.every(t => !("boxes" in t) && !("ownAddresses" in t))).toBe(true);
    expect(sanitizeCustomTabs(JSON.parse(JSON.stringify(tabs)))).toEqual(tabs);
  });
});

describe("タブの条件のキーワードの＋（2つ目からは extraKeywords。2027-01-02）", () => {
  const ks = (keyword: string, mode: "contains" | "not_contains" = "contains", targets: ("subject" | "body")[] = ["subject"]) => ({ keyword, targets, mode });
  it("すべてのキーワードに当てはまるもの（AND）。無い古い形は1つだけ", () => {
    const c = { conditionSets: [{ keywordSearch: ks("請求"), extraKeywords: [ks("至急"), ks("広告", "not_contains")] }] };
    expect(emailMatchesAdvanced(mail({ id: "1", subject: "至急 請求書" }), c, ME)).toBe(true);
    expect(emailMatchesAdvanced(mail({ id: "2", subject: "請求書" }), c, ME)).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "3", subject: "至急 請求書 広告" }), c, ME)).toBe(false);
    expect(emailMatchesAdvanced(mail({ id: "4", subject: "請求書" }), { conditionSets: [{ keywordSearch: ks("請求") }] }, ME)).toBe(true);
  });
  it("空の欄は落として詰める（1つ目が空なら次の欄が1つ目）", () => {
    expect(cleanConditionSet({ keywordSearch: ks("請求"), extraKeywords: [ks(" "), ks("至急")] })).toEqual({ keywordSearch: ks("請求"), extraKeywords: [ks("至急")] });
    expect(cleanConditionSet({ keywordSearch: ks(""), extraKeywords: [ks("至急")] })).toEqual({ keywordSearch: ks("至急") });
    expect(cleanConditionSet({ keywordSearch: ks(""), extraKeywords: [ks("")] })).toBeNull();
    expect(cleanConditionSet({ keywordSearch: ks("請求") })).toEqual({ keywordSearch: ks("請求") });
  });
  it("読み込みは1つ目を含め10まで・形の崩れた欄は落とす・1つ目が無ければ読まない", () => {
    const many = Array.from({ length: 12 }, (_, i) => ks(`語${i}`));
    const read = sanitizeAdvancedSet({ keywordSearch: ks("請求"), extraKeywords: [...many, { keyword: 1 }] });
    expect(read?.extraKeywords).toHaveLength(9);
    expect(sanitizeAdvancedSet({ keywordSearch: ks("請求"), extraKeywords: [{ keyword: "" }, ks("至急")] })?.extraKeywords).toEqual([ks("至急")]);
    expect(sanitizeAdvancedSet({ extraKeywords: [ks("至急")] })).toBeNull();
    expect(sanitizeAdvancedSet({ keywordSearch: ks("請求"), extraKeywords: "x" })).toEqual({ keywordSearch: ks("請求") });
  });
  it("本文を見るキーワードが2つ目にあれば本文が要る。要約・タブの名前にも出す", () => {
    expect(advancedNeedsContent({ conditionSets: [{ keywordSearch: ks("請求"), extraKeywords: [ks("至急", "contains", ["body"])] }] })).toBe(true);
    expect(advancedNeedsContent({ conditionSets: [{ keywordSearch: ks("請求"), extraKeywords: [ks("至急")] }] })).toBe(false);
    expect(summarizeAdvancedSet({ keywordSearch: ks("請求"), extraKeywords: [ks("広告", "not_contains")] })).toBe("件名が「請求」を含む、件名が「広告」を含まない");
    expect(customTabName({ conditionSets: [{ keywordSearch: ks("請求"), extraKeywords: [ks("広告", "not_contains")] }] })).toContain("広告以外");
  });
});
