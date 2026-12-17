import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Email } from "../types/email";
import { messageMatchesFilter, setNeedsHeaderInfo, type ConditionSet } from "./filterMatch";
import { MAX_SEARCH_RECIPIENTS, MAX_SEARCH_SIZE_MB, normalizeRange, parseRangeInput, rangeInverted, searchAdvanced } from "./advancedConditions";
import { conditionQueryTerms, planServerSearch } from "./searchQuery";
import { EMPTY_SEARCH_MARKS } from "./searchMarks";
import { unsupportedConditions } from "./gmailFilters";
import { emailInSearchTabs, roomInSearchTabs, searchTabChoices } from "./searchTab";

// 検索画面の整理（2026-12-16 の本人の指示）。画面は部品の中身を読んで確かめ、判定は純粋関数で確かめる
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const ME = "me@example.com";
const MB = 1024 * 1024;
const mail = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "s", from: "a@example.com", to: ME, date: "2026-12-10T03:00:00.000Z", body: "", snippet: "", labelIds: ["INBOX"], accountId: ME, ...o });
const match = (e: Email, set: ConditionSet) => messageMatchesFilter(e, { accountEmail: ME, conditionSets: [set] }, ME);

const search = () => read("app/components/modals/SearchModal.tsx");
// 検索の条件の画面（結果の画面の前まで）
const conditionsView = () => { const s = search(); return s.slice(s.indexOf('<SheetHeader title="検索" />'), s.indexOf("検索結果専用画面")); };
// タブの条件の画面（ConditionSetForm）と、検索の条件（SearchConditionForm。2026-12-16 に分けた）
const form = () => { const s = read("app/components/modals/AdvancedConditionsEditor.tsx"); return s.slice(s.indexOf("export function ConditionSetForm"), s.indexOf("// ---- 検索画面の条件")); };
const searchForm = () => { const s = read("app/components/modals/AdvancedConditionsEditor.tsx"); return s.slice(s.indexOf("// ---- 検索画面の条件"), s.indexOf("export function ConditionSetList")); };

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
    expect(v).toContain('if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void runSearch(); }');
    // Android で Enter が「次へ」になって宛先の人数へ飛ばないよう、キーボードの Enter を検索にする
    expect(v).toContain('enterKeyHint="search"');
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
  it("タブの条件の画面の期間（指定しない〜今年・日付の範囲を指定する）は今のまま", () => {
    const f = form();
    expect(f).toContain("日付の範囲を指定する");
    expect(f).toContain("DATE_PRESETS.map");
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
  it("タブの受け取ったアドレスも折り返す", () => {
    const f = form();
    expect(f).not.toContain("truncate max-w-[220px]");
    expect(f).toContain("break-all");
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
    // 検索の条件にはカテゴリ・スター・重要マークを出さない（タブの条件の画面には残す）
    for (const w of ["カテゴリ", "スター", "重要マーク"]) expect(searchForm()).not.toContain(`label="${w}"`);
    expect(form()).toContain("カテゴリ（Gmail の受信トレイのタブ）");
    expect(form()).toContain('<ThreeWayToggle label="スター"');
    expect(form()).toContain('<ThreeWayToggle label="重要マーク"');
  });
  it("選べるタブは種類のタブ（非表示も）・追加したタブ（「指定しない」は 2026-12-16 に廃止。全部選んで [すべて]）", () => {
    const choices = searchTabChoices([{ value: "custom:abcd", label: "請求" }], ["otp", "starred"]);
    expect(choices.map(c => c.value)).toEqual(["individual", "group", "archive", "spam", "trash", "promotions", "social", "forums", "updates", "otp", "starred", "important", "custom:abcd"]);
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
  it("タブの判定は一覧と同じ仕組み（listForChatTab・tabEmailFilter）を使い、タブだけでは検索できない", () => {
    const s = search();
    expect(s).toContain("app.computed.listForChatTab(tab, ALL_ACCOUNT_TAB)");
    expect(s).toContain("app.computed.tabEmailFilter(tab)");
    expect(s).not.toContain("|| pickedTabs.length > 0");
  });
  it("タブの条件の画面（TabEdit）は今までどおり search を付けずに使う", () => {
    expect(read("app/components/modals/TabEdit.tsx")).toContain("<ConditionSetForm value={draft} onChange={setDraft} showText={false} ownAddressOptions={ownOptions} />");
  });
});

describe("8・10. 宛先の人数・添付のサイズは数字だけの下限・上限", () => {
  it("上限は 500 人・25MB", () => {
    expect(MAX_SEARCH_RECIPIENTS).toBe(500);
    expect(MAX_SEARCH_SIZE_MB).toBe(25);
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
  it("既定値の端（下限0・上限＝上限値）は条件にしない", () => {
    expect(normalizeRange({ min: 0, max: 500 }, 500)).toBeUndefined();
    expect(normalizeRange({}, 500)).toBeUndefined();
    expect(normalizeRange({ min: 1, max: 500 }, 500)).toEqual({ min: 1 });
    expect(normalizeRange({ min: 0, max: 499 }, 500)).toEqual({ max: 499 });
    expect(searchAdvanced({ conditionSets: [{ recipientCount: { min: 0, max: 500 }, sizeRangeMb: { max: 25 } }] }).conditionSets).toEqual([]);
    expect(searchAdvanced({ conditionSets: [{ recipientCount: { min: 2 }, sizeRangeMb: { min: 0, max: 10 } }] }).conditionSets[0]).toEqual({ recipientCount: { min: 2 }, sizeRangeMb: { max: 10 } });
  });
  it("宛先の人数（自分を除く参加者）は両端を含む", () => {
    const two = mail({ id: "1", from: "a@example.com", to: `${ME}, c@example.com` });
    expect(match(two, { recipientCount: { min: 2, max: 2 } })).toBe(true);
    expect(match(two, { recipientCount: { min: 3 } })).toBe(false);
    expect(match(two, { recipientCount: { max: 1 } })).toBe(false);
    expect(match(mail({ id: "2" }), { recipientCount: { max: 1 } })).toBe(true);
    expect(match(mail({ id: "3" }), { recipientCount: { min: 0, max: 0 } })).toBe(false);
  });
  it("添付のサイズ（MB。メール全体の大きさ）は両端を含み、大きさの分からないメールは一致させない", () => {
    expect(match(mail({ id: "1", sizeEstimate: 2 * MB }), { sizeRangeMb: { min: 2, max: 2 } })).toBe(true);
    expect(match(mail({ id: "2", sizeEstimate: 2 * MB + 1 }), { sizeRangeMb: { max: 2 } })).toBe(false);
    expect(match(mail({ id: "3", sizeEstimate: 2 * MB - 1 }), { sizeRangeMb: { min: 2 } })).toBe(false);
    expect(match(mail({ id: "4" }), { sizeRangeMb: { max: 25 } })).toBe(false);
    expect(setNeedsHeaderInfo({ sizeRangeMb: { min: 1 } }, mail({ id: "5" }))).toBe(true);
  });
  it("添付のサイズは Gmail の検索式にする（境目を含むよう1バイト広げる）", () => {
    expect(conditionQueryTerms({ sizeRangeMb: { min: 1, max: 2 } }, 0)).toEqual([`larger:${MB - 1}`, `smaller:${2 * MB + 1}`]);
    expect(conditionQueryTerms({ sizeRangeMb: { max: 0 } }, 0)).toEqual(["smaller:1"]);
    expect(planServerSearch({ keyword: "", marks: EMPTY_SEARCH_MARKS, set: { recipientCount: { min: 2 } }, boxes: [], defaultBoxes: [] }).narrowed).toBe(false);
  });
  it("Gmail のフィルターでは使えない条件として扱う", () => {
    expect(unsupportedConditions({ recipientCount: { min: 2 } })).toContain("検索・タブだけの条件");
    expect(unsupportedConditions({ sizeRangeMb: { max: 3 } })).toContain("検索・タブだけの条件");
  });
  it("画面：数字だけの入力欄（inputMode numeric）で、「宛先の人数」と「添付のサイズ」。下限が上限を超えたら伝えて検索を押せない", () => {
    const f = read("app/components/modals/AdvancedConditionsEditor.tsx");
    expect(f).toContain('inputMode="numeric"');
    expect(f).toContain('<NumberRangeField label="宛先の人数" unit="人" limit={MAX_SEARCH_RECIPIENTS}');
    expect(f).toContain('<NumberRangeField label="添付のサイズ" unit="MB" limit={MAX_SEARCH_SIZE_MB}');
    expect(f).not.toContain("宛て先の人数");
    expect(f).toContain("下限が上限を超えています");
    // アドレス・タブ・場所・方向を変えただけでは検索できない。ただし場所で受信箱が選択されていないときは除く（2026-12-17 本人訂正）。
    // 対象が多すぎる条件（宛先の役割で To を含む・メーリングリスト経由／転送／返信の「いいえ」・添付「なし」）も押せる理由にならない（2026-12-17 本人指示）。
    // 判定は lib/searchRun.ts の canRunSearch（searchRun.test.ts）
    expect(search()).toContain("const canSearch = canRunSearch({ keyword, set: setForServer, boxes, rangeError });");
    expect(search()).not.toContain("boxesChanged");
  });
});

describe("9. カレンダーの招待の廃止（検索）", () => {
  it("検索ではカレンダーの招待を出さない（タブの条件の画面には残す）", () => {
    expect(searchForm()).not.toContain('label="カレンダーの招待"');
    expect(form()).toContain('<ThreeWayToggle label="カレンダーの招待"');
  });
});

describe("11. 「詳細条件を消す」の廃止（検索）", () => {
  it("検索の画面に消すボタンは無い", () => {
    expect(search()).not.toContain("clearDetail");
    expect(search()).not.toContain("詳細条件を消す");
  });
});
