import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Email } from "../types/email";
import { messageMatchesFilter, setNeedsHeaderInfo, type ConditionSet } from "./filterMatch";
import { MAX_SEARCH_RECIPIENTS, normalizeRange, parseRangeInput, rangeInverted, dropInvertedEnd, searchAdvanced } from "./advancedConditions";
import { conditionQueryTerms, planServerSearch } from "./searchQuery";
import { EMPTY_SEARCH_MARKS } from "./searchMarks";
import { unsupportedConditions } from "./gmailFilters";
import { emailInSearchTabs, roomInSearchTabs, searchTabChoices } from "./searchTab";

// 検索画面の整理（2026-12-16 の本人の指示）。画面は部品の中身を読んで確かめ、判定は純粋関数で確かめる
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const ME = "me@example.com";
const mail = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "s", from: "a@example.com", to: ME, date: "2026-12-10T03:00:00.000Z", body: "", snippet: "", labelIds: ["INBOX"], accountId: ME, ...o });
const match = (e: Email, set: ConditionSet) => messageMatchesFilter(e, { accountEmail: ME, conditionSets: [set] }, ME);

const search = () => read("app/components/modals/SearchModal.tsx");
// 検索の条件の画面（結果の画面の前まで）
const conditionsView = () => { const s = search(); return s.slice(s.indexOf('<SheetHeader title="検索" />'), s.indexOf("検索結果専用画面")); };
// タブの条件（TabConditionForm。2026-12-18 に検索画面と同じUIへ統一）と、検索の条件（SearchConditionForm）
const form = () => { const s = read("app/components/modals/AdvancedConditionsEditor.tsx"); return s.slice(s.indexOf("export function TabConditionForm"), s.indexOf("export function ConditionSetList")); };
const searchForm = () => { const s = read("app/components/modals/AdvancedConditionsEditor.tsx"); return s.slice(s.indexOf("// ---- 検索画面の条件"), s.indexOf("// ---- タブの条件")); };

describe("1. 案内文の廃止", () => {
  it("「キーワードを入れるか、詳細条件…」の案内は無い", () => {
    expect(search()).not.toContain("キーワードを入れるか");
  });
});

describe("2. 左下のキャンセル・戻るの廃止（× ／ ← と重なるため）", () => {
  it("共通のフッター（SheetFooter）はキャンセルを持たず、主ボタンを右下に置く", () => {
    const kit = read("app/components/kit.tsx");
    const footer = kit.slice(kit.indexOf("export function SheetFooter"), kit.indexOf("export function SubSheet"));
    expect(footer).not.toContain("キャンセル");
    expect(footer).not.toContain("onCancel");
    expect(footer).toContain("justify-end");
  });
  it("フッターを使う画面はどれもキャンセルを渡さない（検索・タブ・フィルター・ラベル・リセット・作成／転送・確認）", () => {
    for (const f of ["SearchModal", "TabEdit", "FilterTool", "LabelEditModal", "ResetSelect", "ComposeNewChatModal", "ConfirmModals"]) {
      expect(read(`app/components/modals/${f}.tsx`)).not.toContain("SheetFooter onCancel");
    }
  });
  it("MultiPickRow（アドレスの選択など）は × と右下の「決定」だけ", () => {
    const kit = read("app/components/kit.tsx");
    const row = kit.slice(kit.indexOf("export function MultiPickRow"), kit.indexOf("// ---- 選択（ドロップダウンの代わり"));
    expect(row).toContain("<SheetFooter><Button");
    expect(row).not.toContain("キャンセル");
  });
});

describe("3. 検索ボタンは固定表示のまま中央", () => {
  it("条件の画面の検索ボタンはスクロールする中身の外の SheetFooter にあり、キーワードの欄の横には無い", () => {
    const v = conditionsView();
    const footer = v.slice(v.indexOf("<SheetFooter>"));
    expect(footer).toContain("runSearch");
    expect(footer).toMatch(/isServerSearching \? "検索中…" : "検索"/);
    expect(v.slice(0, v.indexOf("<SheetFooter>"))).not.toContain("trailing=");
  });
  it("検索の実行は検索ボタンと Enter だけ（入力中には動かない）", () => {
    const v = conditionsView();
    expect(v.match(/runSearch\(\)/g)?.length).toBe(2);
    expect(v).toContain("onEnter={() => { void runSearch(); }}");
    // Android で Enter が「次へ」になって宛先の人数へ飛ばないよう、キーボードの Enter を検索にする（部品 SearchKeywordBlock）
    expect(read("app/components/modals/AdvancedConditionsEditor.tsx")).toContain('enterKeyHint="search"');
  });
});

describe("4. 枠・「詳細条件」の見出し・いまの値の要約の廃止", () => {
  it("検索は DetailConditions（見出し・要約の枠）を使わず、キーワードと条件を同じ並びに置く", () => {
    const s = search();
    expect(s).not.toContain("<DetailConditions");
    expect(s).not.toContain("detailSummary");
    expect(conditionsView()).not.toContain("border-b border-line");
  });
});

describe("5. 期間は開始・終了の日付だけ（検索）", () => {
  it("検索では「日付の範囲を指定する」と「指定しない〜今年」を出さず、日付を常に出す", () => {
    const searchPart = searchForm();
    expect(searchPart).toContain('label="開始日"');
    expect(searchPart).toContain('label="終了日"');
    expect(searchPart).not.toContain("日付の範囲を指定する");
    expect(searchPart).not.toContain("DATE_PRESETS");
    expect(searchPart).not.toContain("dateOn");
  });
  it("タブの条件は検索画面と同じ部品（SearchConditionForm）で期間も同じ。相対の期間は出さない", () => {
    const f = form();
    expect(f).toContain("<SearchConditionForm ");
    expect(f).not.toContain("相対の期間");
    expect(f).not.toContain("DATE_PRESETS");
  });
  it("未入力の日付は指定なし（空の期間は落とす）", () => {
    expect(searchAdvanced({ conditionSets: [{ dateRange: {} }] }).conditionSets).toEqual([]);
    expect(searchAdvanced({ conditionSets: [{ dateRange: { from: "2026-12-01" } }] }).conditionSets[0].dateRange).toEqual({ from: "2026-12-01" });
  });
});

describe("6. アドレスの選択で長いアドレスが読める", () => {
  it("検索のアドレスは1行に1つ・折り返して出す（切り詰めない）", () => {
    const v = conditionsView();
    const addr = v.slice(v.indexOf('<PickField label="アドレス"'), v.indexOf("</PickField>", v.indexOf('<PickField label="アドレス"')));
    expect(addr).toContain("break-all");
    expect(addr).not.toContain("truncate");
    expect(addr).not.toContain("max-w-[220px]");
  });
  it("タブのアドレスも検索画面と同じ∨（PickField・CheckList）で選び、長いアドレスは折り返す", () => {
    const f = form();
    expect(f).toContain('<PickField label="アドレス"');
    expect(f).toContain('<CheckList label="アドレス"');
    expect(read("app/components/kit.tsx")).toContain("break-all");
  });
});

describe("7. カテゴリ→タブ（検索だけ）・スター・重要マーク・ラベルの廃止", () => {
  it("検索の画面にタブの選択があり、カテゴリ・スター・重要マーク・ラベルの入口は無い", () => {
    const s = search();
    expect(conditionsView()).toContain('<PickField label="タブ"');
    expect(s).toContain("<SearchConditionForm ");
    // 結果のアクションバーの「ラベル」（付ける操作）は残す。条件の画面にラベルの条件は無い
    expect(conditionsView()).not.toContain("ラベル");
    expect(s).not.toContain("LabelChoiceList");
    expect(s).not.toContain("toggleSearchLabel");
    // 検索の条件にもタブの条件にも、カテゴリ・スター・重要マークは出さない（2026-12-18。タブも検索と同じ画面）
    for (const w of ["カテゴリ", "スター", "重要マーク"]) { expect(searchForm()).not.toContain(`label="${w}"`); expect(form()).not.toContain(`label="${w}"`); }
  });
  it("選べるタブは種類のタブ（非表示も）・追加したタブ（「指定しない」は 2026-12-16 に廃止。全部選んで [すべて]）", () => {
    const choices = searchTabChoices([{ value: "custom:abcd", label: "請求" }], ["otp", "starred"]);
    expect(choices.map(c => c.value)).toEqual(["individual", "archive", "spam", "trash", "promotions", "social", "forums", "updates", "otp", "starred", "important", "unread", "custom:abcd"]);
    expect(choices.find(c => c.value === "otp")!.label).toBe("OTP（非表示）");
    expect(choices.find(c => c.value === "promotions")!.label).toBe("プロモーション");
  });
  it("選んだタブのどれかに出るチャットと、どれかのタブの対象メールだけを結果に出す（全部選べば [] で問わない）", () => {
    const rooms: Record<string, Set<string>> = { group: new Set(["r1"]), starred: new Set(["r1", "r2"]) };
    const roomsOf = (t: string) => rooms[t] || new Set<string>();
    const starred = (e: { starred: boolean }) => e.starred;
    const filterOf = (t: string) => (t === "starred" ? starred : null);
    expect(roomInSearchTabs([], "r9", roomsOf)).toBe(true);
    expect(roomInSearchTabs(["group"], "r1", roomsOf)).toBe(true);
    expect(roomInSearchTabs(["group"], "r2", roomsOf)).toBe(false);
    expect(roomInSearchTabs(["group", "starred"], "r2", roomsOf)).toBe(true);
    expect(emailInSearchTabs(["starred"], "r1", { starred: true }, roomsOf, filterOf)).toBe(true);
    expect(emailInSearchTabs(["starred"], "r1", { starred: false }, roomsOf, filterOf)).toBe(false);
    expect(emailInSearchTabs(["starred"], "r9", { starred: true }, roomsOf, filterOf)).toBe(false);
    expect(emailInSearchTabs(["starred"], undefined, { starred: true }, roomsOf, filterOf)).toBe(false);
    // 個人・グループは対象メールの絞り込みが無い（そのチャットのメールすべて）。どれかのタブで見えれば出す
    expect(emailInSearchTabs(["group"], "r1", { starred: false }, roomsOf, filterOf)).toBe(true);
    expect(emailInSearchTabs(["group", "starred"], "r1", { starred: false }, roomsOf, filterOf)).toBe(true);
    expect(emailInSearchTabs(["group", "starred"], "r2", { starred: false }, roomsOf, filterOf)).toBe(false);
    expect(emailInSearchTabs([], undefined, { starred: false }, roomsOf, filterOf)).toBe(true);
  });
  it("タブの判定は一覧と同じ仕組み（listForChatTab・tabEmailFilter）を使い、タブだけでも検索できる", () => {
    const s = search();
    expect(s).toContain("app.computed.listForChatTab(tab, ALL_ACCOUNT_TAB)");
    expect(s).toContain("app.computed.tabEmailFilter(tab)");
    expect(s).toContain("tabs: pickedTabs");
    expect(s).toContain("|| pickedTabs.length > 0");
  });
  it("タブの条件の編集は別のモーダル、追加は下に展開し、どちらも検索画面と同じUI（TabConditionForm）", () => {
    const t = read("app/components/modals/TabEdit.tsx");
    expect(t).toContain("<TabConditionForm value={draft} onChange={setDraft} ownAddressOptions={ownOptions} />");
    expect(t).toContain("open={setIndex !== null}");
    expect(t).toContain('label="条件を編集"');
    expect(t).not.toContain("条件を追加");
    // 2026-12-22：追加はフィルターの条件と同じ開閉の見出し（kit の CollapsibleSection）で下に展開する。追加を押さずに保存しても入力中のセットを含める
    expect(t).toContain("<TabConditionForm value={newSet}");
    expect(t).toContain("const conditions = { ...withPending,");
    const ed = read("app/components/modals/AdvancedConditionsEditor.tsx");
    const list = ed.slice(ed.indexOf("export function ConditionSetList"));
    expect(list).toContain("<CollapsibleSection title=\"条件セットを追加\"");
    expect(list).not.toContain("onAdd");
    expect(read("app/components/modals/FilterTool.tsx")).not.toContain("function CollapsibleSection");
    // タブの名前はほかの画面と同じ見出し付きの入力欄（kit の InputField）
    expect(t).toContain('<InputField label="タブの名前"');
  });
});

describe("8・10. 宛先の人数は数字だけの下限・上限（添付のサイズは2026-12-17に廃止）", () => {
  it("上限は 500 人", () => {
    expect(MAX_SEARCH_RECIPIENTS).toBe(500);
  });
  it("数字以外は受け付けず（全角の数字は読む）、上限を超えたら上限に丸め、空は既定値（undefined）", () => {
    expect(parseRangeInput("", 500)).toBeUndefined();
    expect(parseRangeInput("abc", 500)).toBeUndefined();
    expect(parseRangeInput("0", 500)).toBe(0);
    expect(parseRangeInput("12a3", 500)).toBe(123);
    expect(parseRangeInput("-5", 500)).toBe(5);
    expect(parseRangeInput("1.5", 25)).toBe(15);
    expect(parseRangeInput("３０", 500)).toBe(30);
    expect(parseRangeInput("499", 500)).toBe(499);
    expect(parseRangeInput("500", 500)).toBe(500);
    expect(parseRangeInput("501", 500)).toBe(500);
    expect(parseRangeInput("99999999999", 500)).toBe(500);
    expect(parseRangeInput("26", 25)).toBe(25);
  });
  it("下限が上限を超えたら逆転（空の端は既定値で比べる）", () => {
    expect(rangeInverted(undefined, 500)).toBe(false);
    expect(rangeInverted({ min: 5, max: 5 }, 500)).toBe(false);
    expect(rangeInverted({ min: 6, max: 5 }, 500)).toBe(true);
    expect(rangeInverted({ min: 500 }, 500)).toBe(false);
    expect(rangeInverted({ max: 0 }, 500)).toBe(false);
    expect(rangeInverted({ min: 1, max: 0 }, 500)).toBe(true);
  });
  it("欄を離れたとき下限が上限を超えていたら、直前まで入力していた端を捨てる", () => {
    expect(dropInvertedEnd(undefined, "min", 500)).toBeUndefined();
    const ok = { min: 5, max: 5 };
    expect(dropInvertedEnd(ok, "min", 500)).toBe(ok);
    expect(dropInvertedEnd({ min: 6, max: 5 }, "min", 500)).toEqual({ max: 5 });
    expect(dropInvertedEnd({ min: 6, max: 5 }, "max", 500)).toEqual({ min: 6 });
    expect(dropInvertedEnd({ min: 1, max: 0 }, "max", 500)).toEqual({ min: 1 });
    // 捨てて両端とも無くなれば条件なし（片方だけでは超えない：空の端は既定値）
    expect(dropInvertedEnd({ min: 500 }, "min", 500)).toEqual({ min: 500 });
    expect(dropInvertedEnd({ max: 0 }, "max", 500)).toEqual({ max: 0 });
  });
  it("既定値の端（下限0・上限＝上限値）は条件にしない", () => {
    expect(normalizeRange({ min: 0, max: 500 }, 500)).toBeUndefined();
    expect(normalizeRange({}, 500)).toBeUndefined();
    expect(normalizeRange({ min: 1, max: 500 }, 500)).toEqual({ min: 1 });
    expect(normalizeRange({ min: 0, max: 499 }, 500)).toEqual({ max: 499 });
    expect(searchAdvanced({ conditionSets: [{ recipientCount: { min: 0, max: 500 } }] }).conditionSets).toEqual([]);
    expect(searchAdvanced({ conditionSets: [{ recipientCount: { min: 2 } }] }).conditionSets[0]).toEqual({ recipientCount: { min: 2 } });
    // 廃止した添付のサイズが古い入力に残っていても、検索条件から外す
    const legacy = { recipientCount: { min: 2 }, sizeRangeMb: { min: 0, max: 10 } } as ConditionSet;
    expect(searchAdvanced({ conditionSets: [legacy] }).conditionSets[0]).toEqual({ recipientCount: { min: 2 } });
    expect(searchAdvanced({ conditionSets: [{ sizeRangeMb: { max: 10 } } as ConditionSet] }).conditionSets).toEqual([]);
  });
  it("宛先の人数（自分を除く参加者）は両端を含む", () => {
    const two = mail({ id: "1", from: "a@example.com", to: `${ME}, c@example.com` });
    expect(match(two, { recipientCount: { min: 2, max: 2 } })).toBe(true);
    expect(match(two, { recipientCount: { min: 3 } })).toBe(false);
    expect(match(two, { recipientCount: { max: 1 } })).toBe(false);
    expect(match(mail({ id: "2" }), { recipientCount: { max: 1 } })).toBe(true);
    expect(match(mail({ id: "3" }), { recipientCount: { min: 0, max: 0 } })).toBe(false);
  });
  it("添付のサイズとタブのサイズ条件は廃止（判定・取り込みの検索式・画面の入力欄が無い）", () => {
    const legacy = { sizeRangeMb: { min: 2, max: 2 }, size: { comparison: "larger", bytes: 1024 * 1024 } } as unknown as ConditionSet;
    expect(match(mail({ id: "1" }), legacy)).toBe(true);
    expect(setNeedsHeaderInfo(legacy, mail({ id: "2" }))).toBe(false);
    expect(conditionQueryTerms(legacy, 0)).toEqual([]);
    expect(searchAdvanced({ conditionSets: [legacy] }).conditionSets).toEqual([]);
    expect(searchForm()).not.toContain('label="添付のサイズ"');
    expect(searchForm()).not.toContain("sizeRangeMb");
    expect(form()).not.toContain('label="サイズの条件"');
    expect(form()).not.toContain("value.size");
    expect(planServerSearch({ keyword: "", marks: EMPTY_SEARCH_MARKS, set: { recipientCount: { min: 2 } }, boxes: [], defaultBoxes: [] }).narrowed).toBe(false);
  });
  it("Gmail のフィルターでは使えない条件として扱う", () => {
    expect(unsupportedConditions({ recipientCount: { min: 2 } })).toContain("検索・タブだけの条件");
  });
  it("画面：数字だけの入力欄（inputMode numeric）で「宛先の人数」。下限が上限を超えたら欄を離れたときに直し、知らせは出さない", () => {
    const f = read("app/components/modals/AdvancedConditionsEditor.tsx");
    expect(f).toContain('inputMode="numeric"');
    expect(f).toContain('<NumberRangeField label="宛先の人数" unit="人" limit={MAX_SEARCH_RECIPIENTS}');
    expect(f).not.toContain('label="添付のサイズ"');
    expect(f).not.toContain("宛て先の人数");
    expect(f).not.toContain("下限が上限を超えています");
    expect(f).toContain('onBlur={() => leave("min")}');
    expect(f).toContain('onBlur={() => leave("max")}');
    // 検索の制限は全部外した（2026-12-17 本人指示）。アドレス・タブ・場所・方向を変えただけでも、
    // 対象が多い条件だけでも検索できる。初期状態と数字の範囲が逆のときだけ押せない。
    // 判定は lib/searchRun.ts の canRunSearch（searchRun.test.ts）
    expect(search()).toContain("const canSearch = canRunSearch({ keyword, set: setForServer, boxes, defaultBoxes: defaultBoxes(), addrFilter, tabs: pickedTabs, rangeError });");
  });
});

describe("9. カレンダーの招待の廃止（検索）", () => {
  it("検索にもタブの条件にもカレンダーの招待を出さない", () => {
    expect(searchForm()).not.toContain('label="カレンダーの招待"');
    expect(form()).not.toContain('カレンダーの招待');
  });
  it("タブの条件は検索画面と同じ部品だけで作り、タブ専用の条件の項目を持たない", () => {
    const f = form();
    expect(f).toContain("<SearchKeywordBlock ");
    expect(f).toContain("<SearchConditionForm ");
    for (const w of ["SinglePick", "ThreeWayPick", "MultiPick", "差出人のドメイン", "添付ファイル名", "宛先の人数"]) expect(f).not.toContain(w);
  });
});

describe("11. 「詳細条件を消す」の廃止（検索）", () => {
  it("検索の画面に消すボタンは無い", () => {
    expect(search()).not.toContain("clearDetail");
    expect(search()).not.toContain("詳細条件を消す");
  });
});
