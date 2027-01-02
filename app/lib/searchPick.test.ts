import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Email } from "../types/email";
import { criteriaNeedsContent, messageMatchesFilter, type ConditionSet } from "./filterMatch";
import { searchAdvanced } from "./advancedConditions";
import { conditionQueryTerms } from "./searchQuery";
import { unsupportedConditions } from "./gmailFilters";
import { isAllPicked, pickFilter, pickSummary, pickedOf, togglePick } from "./searchPick";

// 検索画面の条件UIの作り替え（2026-12-16 13:02 の本人の指示）。判定は純粋関数、画面は部品の中身を読んで確かめる
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const ME = "me@example.com";
const mail = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "s", from: "a@example.com", to: ME, date: "2026-12-10T03:00:00.000Z", body: "x", snippet: "", labelIds: ["INBOX"], accountId: ME, ...o });
const match = (e: Email, set: ConditionSet) => messageMatchesFilter(e, { accountEmail: ME, conditionSets: [set] }, ME);
const ALL = ["a", "b", "c"] as const;

describe("複数選択（チェックボックス）の選び方", () => {
  it("既定（null）は全部で [すべて]、条件にしない", () => {
    expect(pickedOf(null, ALL)).toEqual(["a", "b", "c"]);
    expect(isAllPicked(null, ALL)).toBe(true);
    expect(pickSummary(null, ALL, x => x.toUpperCase())).toBe("すべて");
    expect(pickFilter(null, ALL)).toEqual([]);
  });
  it("外すと残りだけ、選び直して全部になったら null（[すべて]）に戻る", () => {
    const one = togglePick(null, ALL, "b");
    expect(one).toEqual(["a", "c"]);
    expect(pickSummary(one, ALL, x => x.toUpperCase())).toBe("A・C");
    expect(pickFilter(one, ALL)).toEqual(["a", "c"]);
    expect(togglePick(one, ALL, "b")).toBeNull();
    // 選んだ順でなく選択肢の順に並べる
    expect(togglePick(["c"], ALL, "a")).toEqual(["a", "c"]);
  });
  it("最後の1つは外せない（何も選ばない状態を作らない）", () => {
    expect(togglePick(["a"], ALL, "a")).toEqual(["a"]);
    expect(togglePick(null, ["a"], "a")).toBeNull();
  });
  it("選択肢に無い値・消えた選択肢は無視し、何も残らなければ全部", () => {
    expect(togglePick(["a"], ALL, "z" as "a")).toEqual(["a"]);
    expect(pickedOf(["gone"] as unknown as "a"[], ALL)).toEqual(["a", "b", "c"]);
    expect(pickedOf(["a", "gone"] as unknown as "a"[], ALL)).toEqual(["a"]);
  });
  it("あとから選択肢が増えても、全部選んでいる間（null）は新しいものも選ばれる", () => {
    expect(pickedOf(null, [...ALL, "d"])).toEqual(["a", "b", "c", "d"]);
    expect(isAllPicked(["a", "b", "c"], [...ALL, "d"])).toBe(false);
  });
  it("選択肢が無ければ [すべて]・条件なし", () => {
    expect(pickSummary(null, [], x => x)).toBe("すべて");
    expect(pickFilter(null, [])).toEqual([]);
  });
});

describe("宛先の役割・添付の種類の複数選択（どれかに合えば一致）", () => {
  it("宛先の役割：To か Cc のどちらかにいれば一致", () => {
    const toMe = mail({ id: "1", to: ME });
    const ccMe = mail({ id: "2", to: "b@example.com", cc: ME });
    const bccMe = mail({ id: "3", to: "b@example.com" });
    expect(match(toMe, { recipientRoles: ["to", "cc"] })).toBe(true);
    expect(match(ccMe, { recipientRoles: ["to", "cc"] })).toBe(true);
    expect(match(bccMe, { recipientRoles: ["to", "cc"] })).toBe(false);
    expect(match(bccMe, { recipientRoles: ["bcc"] })).toBe(true);
  });
  it("添付の種類：選んだ種類のどれかの添付があれば一致。招待のパートはカレンダーに数える", () => {
    const pdf = mail({ id: "1", attachments: [{ filename: "a.pdf", mimeType: "application/pdf" }] as Email["attachments"] });
    const img = mail({ id: "2", attachments: [{ filename: "a.png", mimeType: "image/png" }] as Email["attachments"] });
    const ics = mail({ id: "3", hasCalendar: true });
    expect(match(pdf, { attachmentTypes: ["pdf", "image"] })).toBe(true);
    expect(match(img, { attachmentTypes: ["pdf", "image"] })).toBe(true);
    expect(match(img, { attachmentTypes: ["pdf"] })).toBe(false);
    expect(match(ics, { attachmentTypes: ["calendar", "pdf"] })).toBe(true);
    expect(match(mail({ id: "4" }), { attachmentTypes: ["pdf"] })).toBe(false);
  });
  it("添付の種類とファイル名は別々の条件（同じ添付でなくてよい）", () => {
    const two = mail({ id: "1", attachments: [{ filename: "見積.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, { filename: "a.png", mimeType: "image/png" }] as Email["attachments"] });
    expect(match(two, { attachmentTypes: ["image"], attachmentName: "見積" })).toBe(true);
    expect(match(two, { attachmentTypes: ["pdf"], attachmentName: "見積" })).toBe(false);
    expect(match(two, { attachmentTypes: ["image"], attachmentName: "請求" })).toBe(false);
  });
  it("添付の種類は本文が要る条件。空の選択は落とす。宛先の役割は Gmail のフィルターで表せず、添付の種類は表せる（filename:）", () => {
    expect(criteriaNeedsContent({ accountEmail: ME, conditionSets: [{ attachmentTypes: ["pdf"] }] })).toBe(true);
    expect(searchAdvanced({ conditionSets: [{ recipientRoles: [], attachmentTypes: [] }] }).conditionSets).toEqual([]);
    expect(unsupportedConditions({ recipientRoles: ["to"] })).toContain("宛先の役割");
    expect(unsupportedConditions({ attachmentTypes: ["pdf"] })).toEqual([]);
  });
  it("Gmail の検索式：添付の種類がカレンダーだけのときだけ filename:ics", () => {
    expect(conditionQueryTerms({ attachmentTypes: ["calendar"] }, 0)).toEqual(["filename:ics"]);
    expect(conditionQueryTerms({ attachmentTypes: ["calendar", "pdf"] }, 0)).toEqual([]);
    expect(conditionQueryTerms({ recipientRoles: ["to"] }, 0)).toEqual([]);
  });
});

describe("検索画面の並び（見出しの下に∨[値]）", () => {
  const s = read("app/components/modals/SearchModal.tsx");
  const ed = read("app/components/modals/AdvancedConditionsEditor.tsx");
  // キーワードの欄・対象・含む／含まないは部品 SearchKeywordBlock（検索画面とタブの条件で共通。2026-12-18）
  const v = s.slice(s.indexOf('<SheetHeader title="検索" />'), s.indexOf("検索結果専用画面")) + ed.slice(ed.indexOf("export function SearchKeywordBlock"), ed.indexOf("export function SearchConditionForm"));
  const form = ed.slice(ed.indexOf("// ---- 検索画面の条件"), ed.indexOf("export function ConditionSetList"));
  it("キーワードの欄（枠外の小見出しは無い）、その下に∨の行［対象］と［含む／含まない］。アドレス・タブも∨の行", () => {
    expect(v).not.toContain(">キーワード</div>");
    expect(v).not.toContain(">期間</div>");
    expect(v.indexOf('aria-label="キーワード"')).toBeGreaterThan(0);
    expect(v.indexOf('<PickField label="対象"')).toBeGreaterThan(v.indexOf('aria-label="キーワード"'));
    expect(v.indexOf('<PickField label="含む／含まない"')).toBeGreaterThan(v.indexOf('label="対象"'));
    expect(v).toContain('<SearchKeywordBlock ');
    expect(v).toContain('<PickField label="アドレス"');
    expect(v).toContain('<PickField label="タブ"');
    // PickField は項目名（label）を∨の行の左に出す（上の見出しは無い。2026-12-23）
    const kit = read("app/components/kit.tsx");
    const pick = kit.slice(kit.indexOf("export function PickField"), kit.indexOf("export function CheckList"));
    expect(pick).toContain("<PickRowText label={label} value={value} />");
    expect(pick).not.toContain("heading");
  });
  it("対象・アドレス・タブはチェックボックスの複数選択で、「すべて」「指定しない」の選択肢は無い", () => {
    for (const l of ["対象", "アドレス", "タブ"]) expect(v).toContain(`<CheckList label="${l}"`);
    expect(v).not.toContain("指定しない");
    expect(v).not.toContain('address: "", account: ""');
    expect(read("app/lib/searchRun.ts")).not.toContain('all: "すべて"');
  });
  it("含む／含まない・リンク・添付ファイル・転送・返信・メーリングリスト経由はラジオ", () => {
    expect(v).toMatch(/label="含む／含まない"[\s\S]*<RadioGroup label="含む／含まない"/);
    for (const l of ["リンク", "添付ファイル", "転送メール", "返信メール", "メーリングリスト経由"]) expect(form).toContain(`<ThreeWayPick label="${l}"`);
    const three = form.slice(form.indexOf("function ThreeWayPick"), form.indexOf("function MultiPick"));
    expect(three).toContain("<RadioGroup");
  });
  it("添付の種類・宛先の役割・形式・未読既読・方向・場所はチェックボックスの複数選択", () => {
    for (const l of ["添付の種類", "宛先の役割", "形式", "未読・既読", "方向", "場所"]) expect(form).toContain(`<MultiPick label="${l}"`);
    const multi = form.slice(form.indexOf("function MultiPick"), form.indexOf("// 2つのうちの選択"));
    expect(multi).toContain("<CheckList");
    expect(multi).toContain("pickSummary(");
  });
  it("添付の種類は項目で、ファイル名はキーワード対象（入力欄は無い）", () => {
    expect(form).toContain('<MultiPick label="添付の種類"');
    expect(form).not.toContain(">添付のファイル名</div>");
    expect(form).not.toContain("添付の種類・ファイル名");
    // 添付ファイル名は検索画面のキーワード対象として出る（「あり」にしなくても。lib/searchRun.ts）
    expect(read("app/lib/searchRun.ts")).toContain('attachmentName: "添付ファイル名"');
  });
  it("∨のモーダルの × と「決定」はそのモーダルだけを閉じ、検索の実行は検索ボタンと Enter だけ", () => {
    const kit = read("app/components/kit.tsx");
    const pick = kit.slice(kit.indexOf("export function PickField"), kit.indexOf("export function CheckList"));
    expect(pick).toContain("<SheetHeader title={label} onClose={close} />");
    expect(pick).toContain('{typeof children !== "function" && <SheetFooter><Button variant="primary" onClick={close}>決定</Button></SheetFooter>}');
    expect(pick).not.toContain("closeAll");
    // 検索ボタンと、1つ目と＋で足したキーワードの欄の Enter（2027-01-02）
    expect(v.match(/runSearch\(\)/g)?.length).toBe(3);
  });
  it("タブの条件（TabConditionForm）も検索画面と同じ∨で選ぶ", () => {
    const tab = ed.slice(ed.indexOf("export function TabConditionForm"), ed.indexOf("export function ConditionSetList"));
    // 検索画面と同じ部品だけ（条件の項目はタブでも検索と同じ。2026-12-18）
    expect(tab).toContain("<SearchKeywordBlock ");
    expect(tab).toContain("<SearchConditionForm value={value} onChange={onChange} />");
    expect(tab).not.toContain("SinglePick");
  });
});
