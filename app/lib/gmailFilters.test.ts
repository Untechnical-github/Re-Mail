import { describe, it, expect } from "vitest";
import type { ChatConfig } from "../types/mail";
import {
  conditionSetToQuery, unsupportedConditions, actionToGmail, actionsToGmail, gmailToActions, parseGmailFilter, describeGmailCriteria, describeGmailAction,
  sizeToBytes, bytesToSize, extrasToCriteria, criteriaExtras, sanitizeRawCriteria, canChooseUnread, type FilterActions,
  chatArchiveFilter, chatArchiveOf, filtersToCreate, filterKey, legacyFilterToGmail, criteriaSearchQuery, cleanKeyword,
  afterFilterLoad, markScopeMissing, filtersReadable, canApplyToExistingMail, type AccountFilters,
  conditionPartsToQuery, parseGmailFilterParts, splitOrGroups, MAX_FILTER_CONDITIONS,
} from "./gmailFilters";
import { filterConditionLabel } from "./filterSummary";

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
  it("以前の「相手の名前・アドレス」は差出人として変換する。方向は from:me（受信は -from:me）", () => {
    expect(conditionSetToQuery({ direction: "received", textRules: [{ field: "recipientAddress", mode: "contains", keyword: "a@example.com" }] })).toBe('-from:me from:("a@example.com")');
    expect(conditionSetToQuery({ direction: "sent" })).toBe("from:me");
  });
  it("期間・スター・重要・カテゴリ・添付の種類・添付ファイル名・差出人のドメイン・検索のキーワードも Gmail の演算子にする（2026-12-31）", () => {
    const after = Math.floor(new Date(2026, 0, 1).getTime() / 1000) - 1;
    const before = Math.floor(new Date(2026, 1, 1).getTime() / 1000);
    expect(conditionSetToQuery({ dateRange: { from: "2026-01-01", to: "2026-01-31" } })).toBe(`after:${after} before:${before}`);
    expect(conditionSetToQuery({ isStarred: true, isImportant: false, category: "promotions" })).toBe("is:starred -is:important category:promotions");
    expect(conditionSetToQuery({ hasAttachment: true, attachmentTypes: ["presentation", "pdf"] })).toBe("has:attachment filename:(pdf OR ppt OR pptx OR odp OR key)");
    expect(conditionSetToQuery({ attachmentType: "calendar", attachmentName: "見積" })).toBe('filename:(ics) filename:("見積")');
    expect(conditionSetToQuery({ textRules: [{ field: "attachmentName", mode: "not_contains", keyword: "invoice" }] })).toBe('-filename:("invoice")');
    expect(conditionSetToQuery({ isCalendarInvite: true, fromDomain: "Example.com" })).toBe("from:(example.com) filename:ics");
    expect(conditionSetToQuery({ keywordSearch: { keyword: "請求", targets: ["subject", "body"], mode: "contains" } })).toBe('(subject:("請求") OR "請求")');
    expect(conditionSetToQuery({ keywordSearch: { keyword: "請求", targets: ["to", "attachmentName"], mode: "not_contains" } })).toBe('-to:("請求") -filename:("請求")');
    // 2つ目からのキーワード（タブの条件の＋。2027-01-02）も AND で入れる
    expect(conditionSetToQuery({ keywordSearch: { keyword: "請求", targets: ["subject"], mode: "contains" }, extraKeywords: [{ keyword: "広告", targets: ["subject"], mode: "not_contains" }] })).toBe('subject:("請求") -subject:("広告")');
  });
  it("表せない条件（返信・転送・形式・リンク・グループ宛て・宛先の人数・メーリングリスト経由・宛先の役割・相対の期間・壊れた日付）・空の条件・壊れたアドレスは変換しない", () => {
    expect(unsupportedConditions({ isReply: true, isForward: false, format: "html", hasLink: true, isGroup: false, recipientCount: { min: 2 }, isMailingList: true, recipientRoles: ["cc"], datePreset: "7d", dateRange: { from: "2026/01/01" } }))
      .toEqual(["返信メール", "転送メール", "形式", "リンク", "グループ宛て", "宛先の人数", "メーリングリスト経由", "宛先の役割", "相対の期間", "期間"]);
    expect(unsupportedConditions({ direction: "sent", dateRange: { from: "2026-01-01" }, isStarred: true, isImportant: true, category: "social", attachmentTypes: ["image"], attachmentName: "a", fromDomain: "example.com" })).toEqual([]);
    expect(conditionSetToQuery({ recipientRole: "to", textRules: [{ field: "subject", mode: "contains", keyword: "x" }] })).toBeNull();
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
  it("以前の1つだけの実行（移行用）を戻すと、同じ付け外しの複数実行になる", () => {
    expect(gmailToActions(actionToGmail("archive")!)).toEqual({ archive: true });
    expect(gmailToActions(actionToGmail("move", "INBOX")!)).toEqual({ neverSpam: true });
    expect(gmailToActions(actionToGmail("move", "TRASH")!)).toEqual({ trash: true });
  });
});

describe("複数の実行 ↔ Gmail の付け外し（純正の作成画面と同じ項目）", () => {
  it("すべての項目を1つのフィルターにまとめ、戻すと同じになる（往復）", () => {
    const all: FilterActions = { read: true, star: true, label: "Label_7", trash: true, neverSpam: true, important: "always", category: "CATEGORY_UPDATES" };
    const g = actionsToGmail(all)!;
    expect(g).toEqual({ addLabelIds: ["STARRED", "Label_7", "TRASH", "IMPORTANT", "CATEGORY_UPDATES"], removeLabelIds: ["UNREAD", "SPAM"] });
    expect(gmailToActions(g)).toEqual(all);
    const never: FilterActions = { unread: true, important: "never" };
    expect(gmailToActions(actionsToGmail(never)!)).toEqual(never);
  });
  it("何も選んでいない・既読と未読の両方・形の正しくないラベルは作らない", () => {
    expect(actionsToGmail({})).toBeNull();
    expect(actionsToGmail({ read: true, unread: true })).toBeNull();
    // アーカイブと削除は両方選べない。既存に両方入っていたら削除を残してアーカイブを外す
    expect(actionsToGmail({ archive: true, trash: true })).toBeNull();
    expect(gmailToActions({ addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] })).toEqual({ trash: true });
    expect(actionsToGmail({ label: "INBOX" })).toBeNull();
    expect(actionsToGmail({ label: "" })).toBeNull();
  });
  it("Gmail で作ったフィルター（ラベル付け・複数実行）も読める。転送など Re:Mail で設定できない実行は読めない（編集不可）", () => {
    expect(gmailToActions({ addLabelIds: ["Label_12", "IMPORTANT"] })).toEqual({ label: "Label_12", important: "always" });
    expect(gmailToActions({ addLabelIds: ["Label_12"], forward: "x@example.com" })).toBeNull();
    expect(gmailToActions({ removeLabelIds: ["INBOX", "UNREAD"] })).toEqual({ archive: true, read: true });
    expect(gmailToActions({ addLabelIds: ["SPAM"] })).toBeNull();
    expect(gmailToActions({ removeLabelIds: ["STARRED"] })).toBeNull();
    expect(gmailToActions({ addLabelIds: ["Label_1", "Label_2"] })).toBeNull();
    expect(gmailToActions({ addLabelIds: ["IMPORTANT"], removeLabelIds: ["IMPORTANT"] })).toBeNull();
    expect(gmailToActions({})).toBeNull();
  });
  it("説明：ラベルは名前で。読めない付け外しはそのまま", () => {
    const g = { addLabelIds: ["Label_12", "IMPORTANT"], removeLabelIds: ["INBOX"], forward: "x@example.com" };
    expect(describeGmailAction(g, id => (id === "Label_12" ? "仕事" : undefined))).toContain("転送: x@example.com");
    expect(describeGmailAction({ removeLabelIds: ["INBOX"] })).toBe("アーカイブ");
    expect(describeGmailAction({ addLabelIds: ["SPAM", "Label_3"] })).toBe("付ける: 迷惑メール・ラベル Label_3");
  });
});

describe("Gmail のフィルター → 条件（読めないものは null）", () => {
  it("Re:Mail が作った式は元の条件に戻る", () => {
    const set = { textRules: [{ field: "from" as const, mode: "contains" as const, keyword: "田中" }, { field: "subject" as const, mode: "contains" as const, keyword: "Re: 見積" }, { field: "body" as const, mode: "not_contains" as const, keyword: "広告" }], hasAttachment: true, isUnread: true };
    const q = conditionSetToQuery(set, ["me@example.com"])!;
    expect(parseGmailFilter({ criteria: { query: q } })).toEqual({ set, ownAddresses: ["me@example.com"], extras: {} });
  });
  it("方向・期間・スター・重要・カテゴリ・添付の種類・添付ファイル名も元の条件に戻る（往復）", () => {
    const set = {
      direction: "sent" as const, textRules: [{ field: "attachmentName" as const, mode: "contains" as const, keyword: "見積" }],
      dateRange: { from: "2026-03-01", to: "2026-03-31" }, hasAttachment: true, attachmentTypes: ["image" as const, "spreadsheet" as const],
      isStarred: false, isImportant: true, category: "updates" as const,
    };
    expect(parseGmailFilter({ criteria: { query: conditionSetToQuery(set)! } })).toEqual({ set, ownAddresses: [], extras: {} });
    expect(parseGmailFilter({ criteria: { query: "-from:me filename:pdf" } })!.set).toEqual({ direction: "received", attachmentTypes: ["pdf"] });
    expect(parseGmailFilter({ criteria: { query: "filename:report -filename:ics" } })!.set).toEqual({ textRules: [{ field: "attachmentName", mode: "contains", keyword: "report" }, { field: "attachmentName", mode: "not_contains", keyword: "ics" }] });
  });
  it("期間は Re:Mail が作る形（その日の始まりの秒）だけ読む。日付の形・日の途中の秒・重なり・カテゴリの除外は Gmail の形式で編集する", () => {
    expect(parseGmailFilter({ criteria: { query: "after:2026/01/01" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: `after:${Math.floor(new Date(2026, 0, 1, 12).getTime() / 1000)}` } })).toBeNull();
    const s = Math.floor(new Date(2026, 0, 1).getTime() / 1000) - 1;
    expect(parseGmailFilter({ criteria: { query: `after:${s} after:${s}` } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: "-category:social" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: "category:reservations" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: "is:starred -is:starred" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: "filename:(pdf OR jpg)" } })).toBeNull();
  });
  it("Gmail の画面で作った単純なフィルター（From・件名・含まない語・添付）も読む", () => {
    expect(parseGmailFilter({ criteria: { from: "shop@example.com", subject: "注文", negatedQuery: "広告", hasAttachment: true, excludeChats: true } })).toEqual({
      set: { textRules: [{ field: "from", mode: "contains", keyword: "shop@example.com" }, { field: "subject", mode: "contains", keyword: "注文" }, { field: "body", mode: "not_contains", keyword: "広告" }], hasAttachment: true },
      ownAddresses: [], extras: { excludeChats: true },
    });
  });
  it("サイズ・チャットを除外は条件セットとは別に読み、戻すと同じ条件になる", () => {
    const criteria = { query: 'subject:("請求")', ...extrasToCriteria({ size: { comparison: "larger", bytes: sizeToBytes(5, "MB")! }, excludeChats: true }) };
    expect(criteria).toEqual({ query: 'subject:("請求")', size: 5242880, sizeComparison: "larger", excludeChats: true });
    const parsed = parseGmailFilter({ criteria })!;
    expect(parsed.extras).toEqual({ size: { comparison: "larger", bytes: 5242880 }, excludeChats: true });
    expect(bytesToSize(5242880)).toEqual({ value: 5, unit: "MB" });
    expect(bytesToSize(2048)).toEqual({ value: 2, unit: "KB" });
    expect(bytesToSize(1536)).toEqual({ value: 1536, unit: "B" });
    expect(sizeToBytes(0, "MB")).toBeNull();
    expect(sizeToBytes(3000, "MB")).toBeNull();
    expect(criteriaExtras({ size: 10, sizeComparison: "unspecified" })).toBeNull();
    expect(criteriaSearchQuery({ subject: "請求", size: 5242880, sizeComparison: "larger" })).toBe("subject:(請求) larger:5242880");
  });
  it("任意の式（OR・ラベル・期間など）・サイズだけの条件は条件セットで表せないので null（Gmail の形式で編集する）。条件はそのまま出せる", () => {
    expect(parseGmailFilter({ criteria: { query: "from:(a OR b) label:work" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { from: "a@example.com OR b@example.com" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: "older_than:1y" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: "list:info@example.com" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { size: 1000, sizeComparison: "larger" } })).toBeNull();
    expect(parseGmailFilter({ criteria: { query: 'subject:("unclosed' } })).toBeNull();
    expect(parseGmailFilter({ criteria: {} })).toBeNull();
    expect(describeGmailCriteria({ from: "a", query: "label:work", size: 10, sizeComparison: "larger", excludeChats: true })).toBe("From: a ／ 含む: label:work ／ サイズ より大きい 10バイト ／ チャットを除外");
  });
  it("Gmail の形式の条件：欄をそのまま使う（改行は空白に）。条件が無い・長すぎる・壊れたサイズは保存しない", () => {
    expect(sanitizeRawCriteria({ from: " a@example.com OR b@example.com ", query: "label:work\nolder_than:1y", hasAttachment: false, size: 1024, sizeComparison: "smaller" }))
      .toEqual({ from: "a@example.com OR b@example.com", query: "label:work older_than:1y", size: 1024, sizeComparison: "smaller" });
    expect(sanitizeRawCriteria({ excludeChats: true })).toBeNull();
    expect(sanitizeRawCriteria({ query: "x".repeat(1501) })).toBeNull();
    expect(sanitizeRawCriteria({ query: "a", size: -1, sizeComparison: "larger" })).toBeNull();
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
    expect(legacyFilterToGmail(cfg({ filterCriteria: { accountEmail: "me@example.com", conditionSets: [{ isReply: true }] } }))).toEqual({ ok: false, reasons: ["返信メール"] });
    expect(legacyFilterToGmail(cfg({ filterCriteria: { accountEmail: "me@example.com", conditionSets: [{ direction: "sent", isStarred: true }] } }))).toEqual({ ok: true, filters: [{ criteria: { query: "from:me is:starred" }, action: { removeLabelIds: ["INBOX"] } }] });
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
  it("既存のメールに当てるときの検索式（サイズ・チャットを除外・受け取ったアドレスも含める）", () => {
    expect(criteriaSearchQuery({ from: "a@example.com", query: "has:attachment deliveredto:(me+shop@example.com)", negatedQuery: "広告", size: 5242880, sizeComparison: "larger", excludeChats: true }))
      .toBe("from:(a@example.com) has:attachment deliveredto:(me+shop@example.com) -(広告) -in:chats larger:5242880");
    expect(criteriaSearchQuery({ query: "from:(a OR b) label:work" })).toBe("from:(a OR b) label:work");
    expect(criteriaSearchQuery({ size: 10, sizeComparison: "unspecified" })).toBeNull();
    expect(criteriaSearchQuery({})).toBeNull();
  });
  it("保存時の既存メール確認は、迷惑メールにしないだけなら出さない", () => {
    expect(canApplyToExistingMail({ neverSpam: true })).toBe(false);
    expect(canApplyToExistingMail({ neverSpam: true, star: true })).toBe(true);
    expect(canApplyToExistingMail({ trash: true })).toBe(true);
    expect(canApplyToExistingMail({ category: "CATEGORY_UPDATES" })).toBe(true);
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

describe("Gmail と同じに設定できるか（2026-12-14 の監査）", () => {
  it("「未読にする」は Gmail のフィルターに無いので、新しくは選ばせず、以前の D1 のフィルターも移さない", () => {
    expect(canChooseUnread(null)).toBe(false);
    expect(canChooseUnread({ archive: true })).toBe(false);
    expect(canChooseUnread(gmailToActions({ addLabelIds: ["UNREAD"] }))).toBe(true);
    const r = legacyFilterToGmail({ filterAction: "unread", filterContinuous: true, filterCriteria: { accountEmail: "me@example.com", conditionSets: [{ hasAttachment: true }] } });
    expect(r).toEqual({ ok: false, reasons: ["未読にする"] });
  });
  it("Re:Mail で選べる実行はすべて表せる（アーカイブ・既読・スター・ラベル1つ・削除・迷惑メールにしない・重要マーク常に／付けない・カテゴリ。転送は廃止）", () => {
    const all: FilterActions = { read: true, star: true, label: "Label_1", trash: true, neverSpam: true, important: "never", category: "CATEGORY_FORUMS" };
    expect(gmailToActions(actionsToGmail(all)!)).toEqual(all);
    // ユーザーのラベルは1つまで（Gmail の決まり）
    expect(gmailToActions({ addLabelIds: ["Label_1", "Label_2"] })).toBeNull();
  });
});

describe("複数の条件（OR。2027-01-02）", () => {
  const a = { set: { textRules: [{ field: "from" as const, mode: "contains" as const, keyword: "shop" }] }, ownAddresses: [] };
  const b = { set: { textRules: [{ field: "subject" as const, mode: "contains" as const, keyword: "請求" }], hasAttachment: true }, ownAddresses: ["user@example.com"] };
  const empty = { set: {}, ownAddresses: [] };

  it("条件が1つなら今までと同じ形（括弧を付けない）。空の条件は含めない", () => {
    expect(conditionPartsToQuery([a])).toBe(conditionSetToQuery(a.set));
    expect(conditionPartsToQuery([empty, a, empty])).toBe(conditionSetToQuery(a.set));
    expect(conditionPartsToQuery([empty])).toBeNull();
    expect(conditionPartsToQuery([])).toBeNull();
  });
  it("条件ごとに括弧でくくり OR でつなぐ", () => {
    expect(conditionPartsToQuery([a, b])).toBe(`(from:("shop")) OR (subject:("請求") has:attachment deliveredto:(user@example.com))`);
  });
  it("表せない条件・多すぎる・長すぎるときは null", () => {
    expect(conditionPartsToQuery([a, { set: { isReply: true }, ownAddresses: [] }])).toBeNull();
    expect(conditionPartsToQuery(Array.from({ length: MAX_FILTER_CONDITIONS }, () => a))).not.toBeNull();
    expect(conditionPartsToQuery(Array.from({ length: MAX_FILTER_CONDITIONS + 1 }, () => a))).toBeNull();
    const long = { set: { textRules: [{ field: "body" as const, mode: "contains" as const, keyword: "x".repeat(190) }] }, ownAddresses: [] };
    expect(conditionPartsToQuery(Array.from({ length: 8 }, () => long))).toBeNull();
  });
  it("作った形を条件ごとに読み戻す（サイズ・Google Chatを除外するはフィルター全体）", () => {
    const query = conditionPartsToQuery([a, b])!;
    const parsed = parseGmailFilterParts({ criteria: { query, size: 1024, sizeComparison: "larger", excludeChats: true } });
    expect(parsed?.parts).toEqual([a, b]);
    expect(parsed?.extras).toEqual({ size: { comparison: "larger", bytes: 1024 }, excludeChats: true });
  });
  it("条件が1つのフィルターは今までどおり読む", () => {
    const f = { criteria: { from: "shop", query: "is:unread" } };
    expect(parseGmailFilterParts(f)).toEqual({ parts: [{ set: parseGmailFilter(f)!.set, ownAddresses: [] }], extras: {} });
  });
  it("その形でないものは読まない（Gmail の形式で開く）", () => {
    expect(parseGmailFilterParts({ criteria: { query: "(a) OR b" } })).toBeNull();
    expect(parseGmailFilterParts({ criteria: { query: "(a) (b)" } })).toBeNull();
    expect(parseGmailFilterParts({ criteria: { query: "(label:x) OR (a)" } })).toBeNull();
    expect(parseGmailFilterParts({ criteria: { query: "(a) OR (b)", from: "x" } })).toBeNull();
    expect(parseGmailFilterParts({ criteria: { query: "(a" } })).toBeNull();
    expect(splitOrGroups('("a)b") OR (c)')).toEqual(['"a)b"', "c"]);
    expect(splitOrGroups("(a)")).toBeNull();
  });
  it("既存メールの検索では OR の式を括弧でくくる", () => {
    expect(criteriaSearchQuery({ query: "(a) OR (b)", excludeChats: true })).toBe("((a) OR (b)) -in:chats");
    expect(criteriaSearchQuery({ query: "a b" })).toBe("a b");
  });
});

describe("フィルターの条件1つの要約（2027-01-02）", () => {
  it("条件セットと受け取ったアドレスをつなぐ。空なら空文字", () => {
    expect(filterConditionLabel({ textRules: [{ field: "from", mode: "contains", keyword: "shop" }] }, ["user@example.com"])).toBe("shop・受け取り:user@example.com");
    expect(filterConditionLabel({}, [])).toBe("");
  });
});
