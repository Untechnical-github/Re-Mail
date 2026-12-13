import { describe, it, expect } from "vitest";
import type { ChatConfig } from "../types/mail";
import {
  conditionSetToQuery, unsupportedConditions, actionToGmail, gmailToAction, parseGmailFilter, describeGmailCriteria, describeGmailAction,
  chatArchiveFilter, chatArchiveOf, filtersToCreate, filterKey, legacyFilterToGmail, criteriaSearchQuery, cleanKeyword,
  afterFilterLoad, markScopeMissing, filtersReadable, type AccountFilters,
} from "./gmailFilters";

describe("条件 → Gmail の検索式", () => {
  it("差出人・宛先・件名・本文の語（含む／含まない）、添付、未読、受け取ったアドレス", () => {
    expect(conditionSetToQuery({
      textRules: [
        { field: "from", mode: "contains", keyword: "田中" },
        { field: "to", mode: "not_contains", keyword: "list@example.com" },
        { field: "subject", mode: "contains", keyword: "Re: 見積" },
        { field: "body", mode: "not_contains", keyword: "広告" },
      ],
      hasAttachment: true, isUnread: true,
    }, ["Me+Shop@Example.com"])).toBe('from:("田中") -to:("list@example.com") subject:("Re: 見積") -"広告" has:attachment is:unread deliveredto:(me+shop@example.com)');
  });
  it("語の引用符・括弧は除く（式を壊さない）。受け取ったアドレスが複数なら OR", () => {
    expect(conditionSetToQuery({ textRules: [{ field: "subject", mode: "contains", keyword: '請求"(書)' }] }, ["a@example.com", "b@example.com"])).toBe('subject:("請求書") deliveredto:(a@example.com OR b@example.com)');
    expect(cleanKeyword('""()')).toBeNull();
  });
  it("以前の「相手の名前・アドレス」は差出人として、方向「受信」は落として変換する", () => {
    expect(conditionSetToQuery({ direction: "received", textRules: [{ field: "recipientAddress", mode: "contains", keyword: "a@example.com" }] })).toBe('from:("a@example.com")');
  });
  it("表せない条件（送信方向・返信・転送・形式・期間）・空の条件・壊れたアドレスは変換しない", () => {
    expect(unsupportedConditions({ direction: "sent", isReply: true, isForward: false, format: "html", dateRange: { from: "2026-01-01" } })).toEqual(["送信メールのみ", "返信メールか", "転送メールか", "HTML／テキスト", "期間"]);
    expect(conditionSetToQuery({ direction: "sent", textRules: [{ field: "subject", mode: "contains", keyword: "x" }] })).toBeNull();
    expect(conditionSetToQuery({})).toBeNull();
    expect(conditionSetToQuery({ hasAttachment: true }, ["not an address"])).toBeNull();
    expect(conditionSetToQuery({ textRules: [{ field: "body", mode: "contains", keyword: "x".repeat(150) }, { field: "body", mode: "contains", keyword: "y".repeat(150) }, ...Array.from({ length: 10 }, () => ({ field: "body" as const, mode: "contains" as const, keyword: "z".repeat(150) }))] })).toBeNull();
  });
});

describe("実行 ↔ Gmail のラベル", () => {
  it("アーカイブ・スター・削除・既読・未読・移動", () => {
    expect(actionToGmail("archive")).toEqual({ removeLabelIds: ["INBOX"] });
    expect(actionToGmail("star")).toEqual({ addLabelIds: ["STARRED"] });
    expect(actionToGmail("delete")).toEqual({ addLabelIds: ["TRASH"] });
    expect(actionToGmail("read")).toEqual({ removeLabelIds: ["UNREAD"] });
    expect(actionToGmail("unread")).toEqual({ addLabelIds: ["UNREAD"] });
    expect(actionToGmail("move", "INBOX")).toEqual({ removeLabelIds: ["SPAM"] });
    expect(actionToGmail("move", "ARCHIVE")).toEqual({ removeLabelIds: ["INBOX"] });
    expect(actionToGmail("move", "TRASH")).toEqual({ addLabelIds: ["TRASH"] });
    expect(actionToGmail("move", "SPAM")).toBeNull();
  });
  it("戻す：知らない付け外し・転送は null で、説明はそのまま出す", () => {
    expect(gmailToAction({ removeLabelIds: ["INBOX"] })).toEqual({ action: "archive" });
    expect(gmailToAction({ addLabelIds: ["STARRED"], removeLabelIds: [] })).toEqual({ action: "star" });
    expect(gmailToAction({ removeLabelIds: ["SPAM"] })).toEqual({ action: "move", destination: "INBOX" });
    expect(gmailToAction({ addLabelIds: ["Label_12"] })).toBeNull();
    expect(gmailToAction({ removeLabelIds: ["INBOX"], forward: "x@example.com" })).toBeNull();
    expect(describeGmailAction({ addLabelIds: ["Label_12", "IMPORTANT"], forward: "x@example.com" })).toBe("付ける: ラベル Label_12・重要 ／ 転送");
    expect(describeGmailAction({ removeLabelIds: ["INBOX"] })).toBe("アーカイブ");
  });
});

describe("Gmail のフィルター → 条件（表せないものは null）", () => {
  it("Re:Mail が作った式は元の条件に戻る", () => {
    const set = { textRules: [{ field: "from" as const, mode: "contains" as const, keyword: "田中" }, { field: "subject" as const, mode: "contains" as const, keyword: "Re: 見積" }, { field: "body" as const, mode: "not_contains" as const, keyword: "広告" }], hasAttachment: true, isUnread: true };
    const q = conditionSetToQuery(set, ["me@example.com"])!;
    expect(parseGmailFilter({ criteria: { query: q } })).toEqual({ set, ownAddresses: ["me@example.com"] });
  });
  it("Gmail の画面で作った単純なフィルター（From・件名・含まない語・添付）も読む", () => {
    expect(parseGmailFilter({ criteria: { from: "shop@example.com", subject: "注文", negatedQuery: "広告", hasAttachment: true, excludeChats: true } })).toEqual({
      set: { textRules: [{ field: "from", mode: "contains", keyword: "shop@example.com" }, { field: "subject", mode: "contains", keyword: "注文" }, { field: "body", mode: "not_contains", keyword: "広告" }], hasAttachment: true },
      ownAddresses: [],
    });
  });
  it("任意の式（OR・ラベル・期間・大きさなど）は表せないので null。条件はそのまま出せる", () => {
    expect(parseGmailFilter({ criteria: { query: "from:(a OR b) label:work" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { from: "a@example.com OR b@example.com" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: "older_than:1y" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { size: 1000, sizeComparison: "larger" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: 'subject:("unclosed' } })).toBeNull();
    expect(parseGmailFilter({ criteria: {} })).toBeNull();
    expect(describeGmailCriteria({ from: "a", query: "label:work", size: 10, sizeComparison: "larger" })).toBe("From: a ／ 含む: label:work ／ サイズ larger 10");
  });
});

describe("チャットのアーカイブのフィルター", () => {
  it("相手（参加者のいずれか）からのメールをアーカイブする。自分のアドレスが主アドレス以外ならそのアドレスあてだけ", () => {
    expect(chatArchiveFilter(["Tanaka@example.com"])).toEqual({ criteria: { query: "from:(tanaka@example.com)" }, action: { removeLabelIds: ["INBOX"] } });
    const g = chatArchiveFilter(["a@example.com", "b@example.com"], "me+shop@example.com")!;
    expect(g.criteria.query).toBe("from:(a@example.com OR b@example.com) deliveredto:(me+shop@example.com)");
    expect(chatArchiveOf({ ...g })).toEqual({ addresses: ["a@example.com", "b@example.com"], ownAddress: "me+shop@example.com" });
    expect(chatArchiveFilter(["名前だけ"])).toBeNull();
  });
  it("アーカイブ以外の実行・ほかの条件があるものはチャットのアーカイブではない", () => {
    expect(chatArchiveOf({ criteria: { query: "from:(a@example.com)" }, action: { addLabelIds: ["STARRED"] } })).toBeNull();
    expect(chatArchiveOf({ criteria: { query: "from:(a@example.com) has:attachment" }, action: { removeLabelIds: ["INBOX"] } })).toBeNull();
    expect(chatArchiveOf({ criteria: { from: "a@example.com" }, action: { removeLabelIds: ["INBOX"] } })).toBeNull();
  });
});

describe("移行・二重に作らない", () => {
  const cfg = (extra: Partial<ChatConfig>): ChatConfig => ({ filterAction: "archive", filterContinuous: true, filterCriteria: { accountEmail: "me@example.com", conditionSets: [{ textRules: [{ field: "subject", mode: "contains", keyword: "請求" }] }] }, ...extra });
  it("条件セットごとに1つの Gmail フィルターにする。pin はスターとして移す", () => {
    const r = legacyFilterToGmail(cfg({ filterAction: "pin" as unknown as ChatConfig["filterAction"], filterCriteria: { accountEmail: "me@example.com", conditionSets: [{ textRules: [{ field: "subject", mode: "contains", keyword: "A" }] }, { hasAttachment: true }] } }));
    expect(r).toEqual({ ok: true, filters: [
      { criteria: { query: 'subject:("A")' }, action: { addLabelIds: ["STARRED"] } },
      { criteria: { query: "has:attachment" }, action: { addLabelIds: ["STARRED"] } },
    ] });
  });
  it("表せない条件・使えない実行・受信箱を含まない場所は移さず、理由を返す", () => {
    expect(legacyFilterToGmail(cfg({ filterCriteria: { accountEmail: "me@example.com", conditionSets: [{ direction: "sent" }] } }))).toEqual({ ok: false, reasons: ["送信メールのみ"] });
    expect(legacyFilterToGmail(cfg({ filterAction: "move", filterDestination: "SPAM" }))).toEqual({ ok: false, reasons: ["迷惑メールへの移動"] });
    expect(legacyFilterToGmail(cfg({ filterAction: "hide" }))).toMatchObject({ ok: false });
    expect(legacyFilterToGmail(cfg({ filterCriteria: { accountEmail: "me@example.com", boxes: ["sent"], conditionSets: [{ hasAttachment: true }] } }))).toEqual({ ok: false, reasons: ["受信箱以外の場所"] });
    expect(legacyFilterToGmail(cfg({ filterCriteria: { accountEmail: "me@example.com", conditionSets: [] } }))).toMatchObject({ ok: false });
  });
  it("同じ条件・同じ実行のフィルターがもう Gmail にあれば作らない（移行のやり直し・二重の保存）。並びの違いは同じとみなす", () => {
    const a = { criteria: { query: 'subject:("A")' }, action: { addLabelIds: ["STARRED"] } };
    const b = { criteria: { query: "has:attachment" }, action: { removeLabelIds: ["INBOX", "UNREAD"] } };
    const existing = [{ criteria: { query: 'Subject:("A") ' }, action: { addLabelIds: ["STARRED"], removeLabelIds: [] } }];
    expect(filtersToCreate([a, b, b], existing)).toEqual([b]);
    expect(filterKey({ criteria: {}, action: { removeLabelIds: ["UNREAD", "INBOX"] } })).toBe(filterKey({ criteria: {}, action: { removeLabelIds: ["INBOX", "UNREAD"] } }));
  });
  it("既存のメールに当てるときの検索式", () => {
    expect(criteriaSearchQuery({ from: "a@example.com", query: "has:attachment", negatedQuery: "広告" })).toBe("from:(a@example.com) has:attachment -(広告)");
    expect(criteriaSearchQuery({})).toBeNull();
  });
});

describe("権限（gmail.settings.basic）に同意していないアカウントの状態", () => {
  const f = { id: "f1", criteria: { query: "from:(\"a@example.com\")" }, action: { removeLabelIds: ["INBOX"] } };
  const ok: AccountFilters = { status: "ok", filters: [f] };
  it("作成・削除が SCOPE_MISSING で断られたら scope にする（読めている一覧は持ったまま）", () => {
    expect(markScopeMissing(ok)).toEqual({ status: "scope", filters: [f] });
    expect(markScopeMissing(undefined)).toEqual({ status: "scope", filters: [] });
  });
  it("断られたあとは、一覧の取得が以前の権限で通っても scope のまま（再ログインの入口を消さない）", () => {
    expect(afterFilterLoad(ok, true)).toEqual({ status: "scope", filters: [f] });
    expect(afterFilterLoad(ok, false)).toBe(ok);
    // 読めなかった・ログインが切れたは、そちらを優先して出す
    expect(afterFilterLoad({ status: "reauth", filters: [] }, true).status).toBe("reauth");
    expect(afterFilterLoad({ status: "error", filters: [] }, true).status).toBe("error");
  });
  it("scope でも一覧は見せる・チャットのアーカイブの判定に使う。読み込み中・失敗は使わない", () => {
    expect(filtersReadable(ok)).toBe(true);
    expect(filtersReadable({ status: "scope", filters: [] })).toBe(true);
    expect(filtersReadable({ status: "loading", filters: [f] })).toBe(false);
    expect(filtersReadable({ status: "error", filters: [] })).toBe(false);
    expect(filtersReadable(undefined)).toBe(false);
  });
});
