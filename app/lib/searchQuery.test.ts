import { describe, it, expect } from "vitest";
import type { FindBarBoxKey } from "./filterMatch";
import { boxQueryTerm, conditionQueryTerms, extraKeywordTerm, extraKeywordsQuery, MAX_EXTRA_KEYWORD_QUERY, planServerSearch } from "./searchQuery";
import { EMPTY_SEARCH_MARKS } from "./searchMarks";

const DEFAULT: FindBarBoxKey[] = ["inbox", "archive", "sent"];
const NOW = new Date(2026, 11, 10, 12).getTime();
const plan = (o: Partial<Parameters<typeof planServerSearch>[0]> = {}) =>
  planServerSearch({ keyword: "", marks: EMPTY_SEARCH_MARKS, set: undefined, boxes: DEFAULT, defaultBoxes: DEFAULT, now: NOW, ...o });

describe("「検索」ボタンを押せるかと Gmail の検索式", () => {
  it("何も指定していなければ押せない（場所が初期値のままでも）", () => {
    expect(plan().enabled).toBe(false);
    expect(plan({ keyword: "  " }).enabled).toBe(false);
  });
  it("語が空でも、場所の変更・カテゴリ・ドメインだけで押せて、検索式になる", () => {
    expect(plan({ boxes: ["trash"] })).toEqual({ enabled: true, terms: "in:trash", narrowed: true });
    // 受信箱を選ばずアーカイブ・迷惑メールだけでも、その場所を対象に探せる（2026-12-17）
    expect(plan({ boxes: ["archive"] })).toEqual({ enabled: true, terms: "(-in:inbox -in:sent -in:spam -in:trash)", narrowed: true });
    expect(plan({ boxes: ["spam"] })).toEqual({ enabled: true, terms: "in:spam", narrowed: true });
    expect(plan({ boxes: ["archive", "spam", "trash"] })).toEqual({ enabled: true, terms: "((-in:inbox -in:sent -in:spam -in:trash) OR in:spam OR in:trash)", narrowed: true });
    expect(plan({ set: { category: "primary" } })).toEqual({ enabled: true, terms: "category:primary -in:spam -in:trash", narrowed: true });
    expect(plan({ set: { fromDomain: "@Example.com" } })).toEqual({ enabled: true, terms: "from:example.com -in:spam -in:trash", narrowed: true });
  });
  it("場所を何も選ばない（すべて）も押せる。式にできない条件だけでも押せるが、絞れていないと分かる", () => {
    expect(plan({ boxes: [] })).toEqual({ enabled: true, terms: "", narrowed: false });
    expect(plan({ set: { isMailingList: true } })).toEqual({ enabled: true, terms: "-in:spam -in:trash", narrowed: false });
    expect(plan({ set: { hasLink: true } }).enabled).toBe(true);
  });
  it("語・ラベルやスターだけでも押せる", () => {
    expect(plan({ keyword: "見積" }).narrowed).toBe(true);
    expect(plan({ marks: { ...EMPTY_SEARCH_MARKS, starred: true } }).enabled).toBe(true);
  });
  it("場所の式：アーカイブと複数の場所", () => {
    expect(boxQueryTerm(["inbox", "archive", "sent", "spam", "trash"])).toBe("");
    expect(boxQueryTerm(["archive"])).toBe("(-in:inbox -in:sent -in:spam -in:trash)");
    expect(boxQueryTerm(["spam", "trash"])).toBe("(in:spam OR in:trash)");
  });
  it("条件の式：落とすおそれのある条件は式にしない。引用符・括弧は式を壊さない形にする", () => {
    expect(conditionQueryTerms({ direction: "received", textRules: [{ field: "subject", mode: "not_contains", keyword: "x" }], hasAttachment: false, recipientRole: "cc", isGroup: true, format: "html" }, NOW)).toEqual([]);
    expect(conditionQueryTerms({ direction: "sent", textRules: [{ field: "from", mode: "contains", keyword: 'a") OR (b' }], isUnread: false, isCalendarInvite: true }, NOW))
      .toEqual(["from:me", 'from:("a OR b")', "filename:ics", "is:read"]);
  });
  it("期間は秒で指定する（相対と日付の範囲の両方なら狭い方）", () => {
    const from = new Date(2026, 11, 10).getTime() / 1000;
    expect(conditionQueryTerms({ datePreset: "today", dateRange: { from: "2026-12-01" } }, NOW)).toEqual([`after:${from - 1}`, `before:${from + 86400}`]);
  });
});

describe("extraKeywordTerm / extraKeywordsQuery（2つ目からのキーワード）", () => {
  const ALL = ["recipientName", "recipientAddress", "to", "subject", "body", "attachmentName"];
  const term = (keyword: string, targets: string[], mode = "contains") => ({ keyword, targets, mode });
  const rooms = [
    { label: "見積チーム", originalName: "見積チーム", address: null },
    { label: "担当さん", originalName: "山田", address: "yamada@example.com" },
    { label: "別の人", originalName: "別の人", address: "other@example.com" },
  ];
  it("含む：対象ごとの式を OR でつなぐ", () => {
    expect(extraKeywordTerm(term("請求", ["subject"]), rooms)).toBe('(subject:("請求") OR subject:(請求))');
    expect(extraKeywordTerm(term("請求", ["body"]), rooms)).toBe('("請求" OR 請求)');
    expect(extraKeywordTerm(term("a b", ["to", "attachmentName"]), rooms))
      .toBe('(to:("a b") OR to:(a) OR to:(b) OR cc:("a b") OR cc:(a) OR cc:(b) OR filename:("a b") OR filename:(a) OR filename:(b))');
  });
  it("相手の名前は、名前が当たる読み込み済みチャットの相手のアドレスも足す（名前変更したチャット名はヘッダーに無い）", () => {
    const q = extraKeywordTerm(term("担当", ["recipientName"]), rooms);
    expect(q).toContain('from:("担当")');
    expect(q).toContain('from:("yamada@example.com")');
    expect(q).toContain('replyto:("yamada@example.com")');
    expect(q).not.toContain("other@example.com");
    expect(extraKeywordTerm(term("example.com", ["recipientAddress"]), rooms)).toContain('to:("other@example.com")');
  });
  it("当たるチャットにグループがある・多すぎるときは式にしない（落とさないため）", () => {
    expect(extraKeywordTerm(term("見積", ALL), rooms)).toBe("");
    const many = Array.from({ length: 11 }, (_, i) => ({ label: `人${i}`, originalName: `人${i}`, address: `p${i}@example.com` }));
    expect(extraKeywordTerm(term("人", ["recipientName"]), many)).toBe("");
    expect(extraKeywordTerm(term("人", ["recipientName"]), many.slice(0, 10))).toContain("p9@example.com");
  });
  it("含まない：件名・宛先・添付ファイル名の除外だけ（本文・相手は式にしない）", () => {
    expect(extraKeywordTerm(term("広告", ALL, "not_contains"), rooms)).toBe('-to:("広告") -cc:("広告") -subject:("広告") -filename:("広告")');
    expect(extraKeywordTerm(term("広告", ["body", "recipientName"], "not_contains"), rooms)).toBe("");
  });
  it("引用符・括弧は空白にし、語が残らなければ式にしない", () => {
    expect(extraKeywordTerm(term('x") OR (y', ["subject"]), [])).toBe('(subject:("x OR y") OR subject:(x) OR subject:(OR) OR subject:(y))');
    expect(extraKeywordTerm(term('"()"', ["subject"]), [])).toBe("");
  });
  it("語ごとの式を AND でつなぎ、無ければ空", () => {
    expect(extraKeywordsQuery(undefined, rooms)).toBe("");
    expect(extraKeywordsQuery([], rooms)).toBe("");
    expect(extraKeywordsQuery([term("請求", ["subject"]), term("広告", ["subject"], "not_contains")], rooms))
      .toBe('(subject:("請求") OR subject:(請求)) -subject:("広告")');
  });
  it("長さの上限を超える語は入れない（境界ちょうどは入れる）", () => {
    const ex = (n: number) => term("b".repeat(n), ["subject"], "not_contains"); // 式は 13＋n 文字
    const seven = Array.from({ length: 7 }, () => ex(187)); // 200 文字 × 7（区切りを含め 1407）
    const exact = extraKeywordsQuery([...seven, ex(79), term("a", ["subject"])], []);
    expect(exact.length).toBe(MAX_EXTRA_KEYWORD_QUERY - 1);
    expect(exact.includes("subject:(a)")).toBe(false);
    const over = extraKeywordsQuery([...seven, ex(80), ex(1)], []);
    expect(over.includes(`-subject:("${"b".repeat(80)}")`)).toBe(false);
    expect(over.endsWith('-subject:("b")')).toBe(true);
  });
});
