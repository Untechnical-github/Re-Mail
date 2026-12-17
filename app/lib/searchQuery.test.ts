import { describe, it, expect } from "vitest";
import type { FindBarBoxKey } from "./filterMatch";
import { boxQueryTerm, conditionQueryTerms, planServerSearch } from "./searchQuery";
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
    expect(conditionQueryTerms({ direction: "sent", textRules: [{ field: "from", mode: "contains", keyword: 'a") OR (b' }], isUnread: false, size: { comparison: "larger", bytes: 100 }, isCalendarInvite: true }, NOW))
      .toEqual(["from:me", 'from:("a OR b")', "filename:ics", "larger:100", "is:read"]);
  });
  it("期間は秒で指定する（相対と日付の範囲の両方なら狭い方）", () => {
    const from = new Date(2026, 11, 10).getTime() / 1000;
    expect(conditionQueryTerms({ datePreset: "today", dateRange: { from: "2026-12-01" } }, NOW)).toEqual([`after:${from - 1}`, `before:${from + 86400}`]);
  });
});
