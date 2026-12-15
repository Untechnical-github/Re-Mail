import { describe, it, expect } from "vitest";
import { SEARCH_TARGETS, searchSections, roomMatchesSection, emailMatchesSection, pressSearch, backToConditions, type AppliedSearch, type SearchView } from "./searchRun";
import { targetQueryTerm } from "./searchQuery";
import { EMPTY_ADVANCED } from "./advancedConditions";
import { EMPTY_SEARCH_MARKS } from "./searchMarks";

const room = { label: "山田 太郎", originalName: "Taro", address: "taro@example.test" };
const group = { label: "旅行", originalName: "旅行", address: null };
const mail = { subject: "見積の件", body: "請求書を送ります", from: "A <a@example.test>", to: "b@example.test", cc: "c@example.test" };
const draft = (o: Partial<AppliedSearch> = {}): AppliedSearch => ({ keyword: "見積", target: "all", mode: "contains", advanced: EMPTY_ADVANCED, marks: EMPTY_SEARCH_MARKS, addrFilter: [], boxes: [], ...o });

describe("検索の対象と区分", () => {
  it("対象は すべて／相手の名前／相手のアドレス／差出人／宛先／件名／本文 の7つで、既定の「すべて」は今までのすべてのタブと同じ区分", () => {
    expect(SEARCH_TARGETS).toEqual(["all", "recipientName", "recipientAddress", "from", "to", "subject", "body"]);
    expect(searchSections("all", "contains", true)).toEqual(["recipient", "address", "subject", "body"]);
  });
  it("相手の名前・アドレスはチャット、差出人・宛先・件名・本文はメールの一覧", () => {
    expect(searchSections("recipientName", "contains", true)).toEqual(["recipient"]);
    expect(searchSections("recipientAddress", "not_contains", true)).toEqual(["address"]);
    expect(searchSections("from", "contains", true)).toEqual(["from"]);
    expect(searchSections("to", "contains", true)).toEqual(["to"]);
    expect(searchSections("subject", "not_contains", true)).toEqual(["subject"]);
    expect(searchSections("body", "contains", true)).toEqual(["body"]);
  });
  it("「すべて」で含まないは、どの区分にも含まないものをチャットとメールで出す", () => {
    expect(searchSections("all", "not_contains", true)).toEqual(["room", "mail"]);
    expect(roomMatchesSection(room, "room", "not_contains", "taro")).toBe(false); // アドレスに含む
    expect(roomMatchesSection(room, "room", "not_contains", "山田")).toBe(false); // 名前に含む
    expect(roomMatchesSection(room, "room", "not_contains", "zzz")).toBe(true);
    expect(emailMatchesSection(mail, "mail", "not_contains", "見積")).toBe(false); // 件名に含む
    expect(emailMatchesSection(mail, "mail", "not_contains", "請求")).toBe(false); // 本文に含む
    expect(emailMatchesSection(mail, "mail", "not_contains", "zzz")).toBe(true);
  });
  it("キーワードが空なら対象・含む／含まないは効かず、詳細条件に合うメールだけを出す", () => {
    for (const t of SEARCH_TARGETS) for (const m of ["contains", "not_contains"] as const) expect(searchSections(t, m, false)).toEqual(["mail"]);
    expect(emailMatchesSection(mail, "mail", "not_contains", "")).toBe(true);
    expect(roomMatchesSection(room, "recipient", "contains", "")).toBe(false);
  });
});

describe("含む／含まないの判定", () => {
  it("チャット：名前（変更前の名前も）・アドレス。大文字小文字は区別しない。アドレスの無いグループは「含まない」に入る", () => {
    expect(roomMatchesSection(room, "recipient", "contains", "taro")).toBe(true);
    expect(roomMatchesSection(room, "address", "contains", "example.test")).toBe(true);
    expect(roomMatchesSection(room, "address", "contains", "山田")).toBe(false);
    expect(roomMatchesSection(room, "recipient", "not_contains", "山田")).toBe(false);
    expect(roomMatchesSection(group, "address", "not_contains", "taro")).toBe(true);
  });
  it("メール：差出人・宛先（Cc も）・件名・本文", () => {
    expect(emailMatchesSection(mail, "from", "contains", "a@example")).toBe(true);
    expect(emailMatchesSection(mail, "from", "not_contains", "a@example")).toBe(false);
    expect(emailMatchesSection(mail, "to", "contains", "c@example")).toBe(true);
    expect(emailMatchesSection(mail, "subject", "contains", "見積")).toBe(true);
    expect(emailMatchesSection(mail, "subject", "not_contains", "見積")).toBe(false);
    expect(emailMatchesSection(mail, "body", "contains", "請求書")).toBe(true);
  });
  it("本文を取っていないメールは、本文の「含まない」に一致させない（含むか分からないため）", () => {
    const noBody = { ...mail, body: "" };
    expect(emailMatchesSection(noBody, "body", "not_contains", "zzz")).toBe(false);
    expect(emailMatchesSection(noBody, "mail", "not_contains", "zzz")).toBe(false);
    expect(emailMatchesSection(noBody, "mail", "not_contains", "見積")).toBe(false);
    expect(emailMatchesSection(noBody, "subject", "not_contains", "zzz")).toBe(true);
  });
});

describe("検索ボタンを押すまで結果を出さない", () => {
  const closed = { applied: null as AppliedSearch | null, view: "conditions" as SearchView };
  it("開いた直後（applied なし）は結果が無く、押せない条件で押しても何も変わらない", () => {
    expect(closed.applied).toBeNull();
    expect(pressSearch(closed, draft({ keyword: "" }), false)).toBe(closed);
  });
  it("押した時点の条件が結果になり、結果専用画面へ進む", () => {
    const d = draft({ keyword: "見積", target: "subject", mode: "not_contains" });
    const next = pressSearch(closed, d, true);
    expect(next.applied).toEqual(d);
    expect(next.view).toBe("results");
  });
  it("押した後に入力（draft）を変えても、次に押すまで結果の条件は変わらない", () => {
    const first = pressSearch(closed, draft({ keyword: "見積" }), true);
    const edited = draft({ keyword: "請求", target: "body" }); // 入力中。まだ押していない
    expect(first.applied?.keyword).toBe("見積");
    expect(first.applied).not.toBe(edited);
    const second = pressSearch(backToConditions(first), edited, true);
    expect(second.applied?.keyword).toBe("請求");
    expect(second.view).toBe("results");
  });
});

describe("検索の画面の遷移（条件 → 結果専用画面）", () => {
  const pressed = pressSearch({ applied: null as AppliedSearch | null, view: "conditions" as SearchView }, draft(), true);
  it("押せない条件で押しても、条件の画面のまま", () => {
    const c = { applied: null as AppliedSearch | null, view: "conditions" as SearchView };
    expect(pressSearch(c, draft({ keyword: "" }), false).view).toBe("conditions");
  });
  it("← とブラウザバックは条件の画面へ戻り、押した時点の結果は残る", () => {
    const back = backToConditions(pressed);
    expect(back.view).toBe("conditions");
    expect(back.applied).toEqual(pressed.applied);
  });
  it("条件の画面で戻る処理を呼んでも何も変わらない（閉じるのは × の側）", () => {
    const c = { applied: null as AppliedSearch | null, view: "conditions" as SearchView };
    expect(backToConditions(c)).toBe(c);
  });
  it("条件を変えて押し直すと、新しい条件の結果専用画面になる（何度でも往復できる）", () => {
    let st = pressed;
    for (const kw of ["請求", "契約", "見積"]) {
      st = backToConditions(st);
      expect(st.view).toBe("conditions");
      st = pressSearch(st, draft({ keyword: kw }), true);
      expect(st.view).toBe("results");
      expect(st.applied?.keyword).toBe(kw);
    }
  });
});

describe("Gmail の検索式（差出人・宛先）", () => {
  it("含む＋差出人・宛先のときだけ from: / to: の式にする。引用符・括弧は式を壊さない", () => {
    expect(targetQueryTerm("from", "contains", "a@example.test")).toBe('from:("a@example.test")');
    expect(targetQueryTerm("to", "contains", 'x") OR (y')).toBe('to:("x OR y")');
    expect(targetQueryTerm("from", "not_contains", "a")).toBe("");
    expect(targetQueryTerm("subject", "contains", "a")).toBe("");
    expect(targetQueryTerm("from", "contains", "  ")).toBe("");
  });
});
