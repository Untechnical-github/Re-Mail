import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import type { ConditionSet } from "./filterMatch";
import {
  sanitizeCustomTabs, sanitizeConditionSet, customTabName, addCustomTab, updateCustomTab, removeCustomTab, resolveChatTab, customTabValue, customTabIdOf, setTabHidden, sanitizeHiddenTabs,
  emailMatchesTab, customTabRooms, emailsNeedingBodyForTab, tabNeedsContent, newTabId, MAX_CUSTOM_TABS, TAB_NAME_MAX_CHARS, type CustomTab,
} from "./customTabs";
import { sanitizeSyncedSettings, COMMON_SETTING_KEYS, pickCommonSettings } from "./syncedSettings";
import { conditionSetLabel, summarizeConditionSet } from "./filterSummary";

const ME = "me@example.com";
const mail = (id: string, extra: Partial<Email> = {}): Email => ({
  id, threadId: id, subject: "件名", from: "田中 <tanaka@example.net>", to: ME, date: "Mon, 1 Dec 2026 10:00:00 +0900", body: "本文", snippet: "冒頭", labelIds: ["INBOX"], accountId: ME, ...extra,
});
const kwSet = (kw: string): ConditionSet => ({ keywordSearch: { keyword: kw, targets: ["subject"], mode: "contains" } });
const subjectSet = (kw: string): ConditionSet => ({ textRules: [{ field: "subject", mode: "contains", keyword: kw }] });

describe("名前の自動生成（条件から。条件を変えれば変わる）", () => {
  it("条件セットごとの短い表現を ／ でつなぐ", () => {
    expect(customTabName({ conditionSets: [subjectSet("請求書")] })).toBe("請求書");
    expect(customTabName({ conditionSets: [{ direction: "received", isUnread: true }] })).toBe("受信・未読");
    expect(customTabName({ conditionSets: [subjectSet("A"), { hasAttachment: true }] })).toBe("A / 添付あり");
    expect(customTabName({ conditionSets: [{ textRules: [{ field: "body", mode: "not_contains", keyword: "広告" }] }] })).toBe("広告以外");
  });
  it("長いときは切って「…」を付ける。条件が空なら「条件なし」", () => {
    const long = customTabName({ conditionSets: [subjectSet("あ".repeat(50))] });
    expect(long.length).toBe(TAB_NAME_MAX_CHARS);
    expect(long.endsWith("…")).toBe(true);
    expect(customTabName({ conditionSets: [] })).toBe("条件なし");
  });
  it("編集して条件が変わると名前も変わる", () => {
    const tabs = addCustomTab([], [subjectSet("請求書")], "tab11111")!;
    expect(customTabName(tabs[0])).toBe("請求書");
    const edited = updateCustomTab(tabs, "tab11111", [subjectSet("見積もり"), { isForward: true }])!;
    expect(customTabName(edited[0])).toBe("見積もり / 転送");
  });
  it("手で付けた名前があればそれを使い、条件を変えても上書きされない。空に戻せば自動生成に戻る", () => {
    const tabs = addCustomTab([], { conditionSets: [subjectSet("請求書")], name: "  お金  " }, "tab11111")!;
    expect(tabs[0].name).toBe("お金");
    expect(customTabName(tabs[0])).toBe("お金");
    const edited = updateCustomTab(tabs, "tab11111", { conditionSets: [subjectSet("見積もり")], name: "お金" })!;
    expect(customTabName(edited[0])).toBe("お金");
    const cleared = updateCustomTab(edited, "tab11111", { conditionSets: [subjectSet("見積もり")], name: "  " })!;
    expect(cleared[0].name).toBeUndefined();
    expect(customTabName(cleared[0])).toBe("見積もり");
    // 保存の読み取りでも名前が残り、長すぎる名前は上限で切る
    const read = sanitizeCustomTabs([{ id: "tab11111", conditionSets: [subjectSet("請求書")], name: "あ".repeat(50) }]);
    expect(read[0].name).toHaveLength(32);
    expect(customTabName(read[0])).toBe(read[0].name);
  });
  it("フィルターの条件の要約と同じ部品（filterSummary.ts）を使う", () => {
    expect(summarizeConditionSet(subjectSet("請求書"))).toContain("件名が「請求書」を含む");
    expect(conditionSetLabel({ dateRange: { from: "2026-01-01" } })).toBe("2026-01-01〜…");
  });
});

describe("タブの追加・編集・削除", () => {
  it("追加：条件が空なら追加しない。上限（MAX_CUSTOM_TABS）を超えたら追加しない。IDの重なりも追加しない", () => {
    expect(addCustomTab([], [])).toBeNull();
    expect(addCustomTab([], [{}])).toBeNull();
    let tabs: CustomTab[] = [];
    for (let i = 0; i < MAX_CUSTOM_TABS; i++) tabs = addCustomTab(tabs, [subjectSet(`k${i}`)], `tab${String(i).padStart(4, "0")}`)!;
    expect(tabs).toHaveLength(MAX_CUSTOM_TABS);
    expect(addCustomTab(tabs, [subjectSet("x")], "tabzzzz1")).toBeNull();
    expect(addCustomTab(tabs.slice(0, 1), [subjectSet("x")], tabs[0].id)).toBeNull();
  });
  it("編集：そのタブの条件だけを置き換える。無いID・空の条件は何もしない", () => {
    const tabs = addCustomTab(addCustomTab([], [subjectSet("A")], "tabaaaa1")!, [subjectSet("B")], "tabbbbb1")!;
    const edited = updateCustomTab(tabs, "tabaaaa1", [subjectSet("C")])!;
    expect(edited.map(t => t.conditionSets[0].textRules![0].keyword)).toEqual(["C", "B"]);
    expect(updateCustomTab(tabs, "nope1234", [subjectSet("C")])).toBeNull();
    expect(updateCustomTab(tabs, "tabaaaa1", [])).toBeNull();
    expect(tabs[0].conditionSets[0].textRules![0].keyword).toBe("A");
  });
  it("削除：そのタブだけが消える", () => {
    const tabs = addCustomTab(addCustomTab([], [subjectSet("A")], "tabaaaa1")!, [subjectSet("B")], "tabbbbb1")!;
    expect(removeCustomTab(tabs, "tabaaaa1").map(t => t.id)).toEqual(["tabbbbb1"]);
    expect(removeCustomTab(tabs, "nope1234")).toHaveLength(2);
  });
  it("newTabId は決まった形のIDを作る", () => {
    expect(newTabId()).toMatch(/^[a-z0-9]{8}$/);
  });
});

describe("保存（共通設定）の読み取り", () => {
  it("決まった形・上限に整える：壊れた値・IDの重なり・条件の無いタブ・語の長さ", () => {
    const tabs = sanitizeCustomTabs([
      { id: "tab11111", conditionSets: [{ direction: "received", textRules: [{ field: "subject", mode: "contains", keyword: "a".repeat(500) }, { field: "x", mode: "contains", keyword: "z" }, null], extra: 1 }] },
      { id: "tab11111", conditionSets: [subjectSet("重なり")] },
      { id: "BAD", conditionSets: [subjectSet("IDが正しくない")] },
      { id: "tab22222", conditionSets: [] },
      { id: "tab33333", conditionSets: [{}] },
      "x", null,
    ]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0].conditionSets[0].direction).toBe("received");
    // 1つのテキスト条件は、検索と同じキーワードに読み替える（2026-12-18）
    expect(tabs[0].conditionSets[0].textRules).toBeUndefined();
    expect(tabs[0].conditionSets[0].keywordSearch).toEqual({ keyword: "a".repeat(200), targets: ["subject"], mode: "contains" });
    expect(sanitizeCustomTabs("x")).toEqual([]);
    expect(sanitizeConditionSet({ dateRange: { from: "2026/01/01" } })).toBeNull();
  });
  it("共通設定の customTabs として保存・読み戻され、フィルター（chat_configs）には入らない", () => {
    expect(COMMON_SETTING_KEYS).toContain("customTabs");
    const saved = sanitizeSyncedSettings({ sendUndoSeconds: 5, customTabs: [{ id: "tab11111", conditionSets: [subjectSet("請求書")] }], evil: 1 });
    expect(saved.customTabs).toEqual([{ id: "tab11111", conditionSets: [kwSet("請求書")] }]);
    expect((saved as Record<string, unknown>).evil).toBeUndefined();
    expect(pickCommonSettings(saved).customTabs).toHaveLength(1);
    // タブの条件にはアカウントも保存場所も入らない（フィルターと違ってアカウントをまたぐ表示専用）
    expect(Object.keys(saved.customTabs![0]).sort()).toEqual(["conditionSets", "id"]);
  });
});

describe("種類タブの値の解決", () => {
  const tabs: CustomTab[] = [{ id: "tab11111", conditionSets: [subjectSet("A")] }];
  it("追加したタブの値は custom:<id>。消したタブを選んでいたら（読み終えたあとは）個人タブへ戻る", () => {
    expect(customTabIdOf(customTabValue("tab11111"))).toBe("tab11111");
    expect(customTabIdOf("custom:BAD")).toBeNull();
    expect(resolveChatTab("custom:tab11111", tabs, true)).toBe("custom:tab11111");
    expect(resolveChatTab("custom:tab99999", tabs, true)).toBe("individual");
  });
  it("タブをまだ読んでいないあいだは、保存した値のまま（読み込み前に個人タブへ戻さない）", () => {
    expect(resolveChatTab("custom:tab99999", [], false)).toBe("custom:tab99999");
    expect(resolveChatTab("starred", [], false)).toBe("starred");
    expect(resolveChatTab("group", [], true)).toBe("individual"); // 廃止したグループのタブはメインへ
    expect(resolveChatTab(null, [], true)).toBe("individual");
  });
  it("コンタクトのラベルごとのタブは非表示にでき、非表示なら個人タブへ戻る", () => {
    const v = "contact:me%40example.com:abc123";
    expect(resolveChatTab(v, [], true)).toBe(v);
    expect(resolveChatTab(v, [], true, [v])).toBe("individual");
    expect(sanitizeHiddenTabs([v, v, "contact:me%40example.com:a/b", "starred"])).toEqual(["starred", v]);
    expect(sanitizeHiddenTabs(Array.from({ length: 250 }, (_, i) => `contact:me%40example.com:g${i}`))).toHaveLength(200);
    expect(setTabHidden([], v, true)).toEqual([v]);
  });
});

describe("条件に合うチャットの絞り込み（フィルターと同じ判定）", () => {
  const grouped: Record<string, Email[]> = {
    A: [mail("1", { subject: "請求書の件" }), mail("2", { subject: "雑談" })],
    B: [mail("3", { subject: "雑談" })],
    C: [mail("4", { subject: "請求書", labelIds: ["TRASH"] })],
    D: [mail("5", { subject: "請求書", accountId: "work@example.com", to: "work@example.com" })],
  };
  const tab: CustomTab = { id: "tab11111", conditionSets: [subjectSet("請求書")] };
  const shown = (e: Email) => !e.labelIds.includes("TRASH");
  it("条件に合うメール（表示中の場所のもの）を含むチャットだけ。並びは渡した順（ピン留めが先のまま）。アカウントをまたいで効く", () => {
    expect(customTabRooms(tab, ["D", "C", "B", "A"], r => grouped[r], shown, ME)).toEqual(["D", "A"]);
  });
  it("OR：いずれかの条件セットに合えばよい", () => {
    const or: CustomTab = { id: "tab22222", conditionSets: [subjectSet("請求書"), subjectSet("雑談")] };
    expect(customTabRooms(or, ["A", "B", "C"], r => grouped[r], shown, ME)).toEqual(["A", "B"]);
  });
  it("メール自身のアカウントのフィルターとして判定する（別のアカウントのメールも見る）", () => {
    expect(emailMatchesTab(grouped.D[0], tab, ME)).toBe(true);
    expect(emailMatchesTab(mail("9", { subject: "雑談" }), tab, ME)).toBe(false);
  });
  it("本文が要る条件は、本文を取っていないメール（partial）には当てない。取れたら当たる", () => {
    const body: CustomTab = { id: "tab33333", conditionSets: [{ textRules: [{ field: "body", mode: "contains", keyword: "支払い" }] }] };
    expect(tabNeedsContent(body)).toBe(true);
    expect(tabNeedsContent(tab)).toBe(false);
    const lite = mail("7", { partial: true, body: "冒頭だけ（支払い）" });
    const full = mail("7", { body: "本文に支払いがある" });
    expect(emailMatchesTab(lite, body, ME)).toBe(false);
    expect(emailMatchesTab(full, body, ME)).toBe(true);
  });
  it("本文を取る必要があるメール：本文が要る条件のとき、本文を取っていない・画面に出すものを新しい順に上限まで", () => {
    const body: CustomTab = { id: "tab33333", conditionSets: [{ hasAttachment: true }] };
    const list = [mail("a", { partial: true, date: "Mon, 1 Dec 2026 10:00:00 +0900" }), mail("b", { partial: true, date: "Tue, 2 Dec 2026 10:00:00 +0900" }), mail("c"), mail("fake-1", { partial: true }), mail("t", { partial: true, labelIds: ["TRASH"] })];
    expect(emailsNeedingBodyForTab(body, list, shown, 10).map(e => e.id)).toEqual(["b", "a"]);
    expect(emailsNeedingBodyForTab(body, list, shown, 1).map(e => e.id)).toEqual(["b"]);
    expect(emailsNeedingBodyForTab(tab, list, shown, 10)).toEqual([]);
  });
});

describe("スター付き・重要タブの非表示（共通設定 hiddenTabs）", () => {
  it("非表示にしたタブを選んでいたら個人タブ。表示に戻せば戻る", () => {
    expect(resolveChatTab("starred", [], true, ["starred"])).toBe("individual");
    expect(resolveChatTab("important", [], true, ["starred"])).toBe("important");
    expect(resolveChatTab("starred", [], true, [])).toBe("starred");
  });
  it("付け外しと、読み戻すときの整え方（知らない値・重なりは捨てる）", () => {
    expect(setTabHidden([], "important", true)).toEqual(["important"]);
    expect(setTabHidden(["starred", "important"], "starred", false)).toEqual(["important"]);
    expect(sanitizeHiddenTabs(["important", "x", "important", "starred", 3])).toEqual(["starred", "important"]);
    expect(sanitizeHiddenTabs("starred")).toEqual([]);
    expect(sanitizeSyncedSettings({ hiddenTabs: ["important", "group"] }).hiddenTabs).toEqual(["important"]);
  });
});

describe("プロモーション・OTP のタブ（2026-12-14）", () => {
  it("選べて、非表示にしたら個人タブ", () => {
    expect(resolveChatTab("promotions", [], true)).toBe("promotions");
    expect(resolveChatTab("otp", [], true)).toBe("otp");
    expect(resolveChatTab("otp", [], true, ["otp"])).toBe("individual");
    expect(sanitizeHiddenTabs(["promotions", "otp", "x"])).toEqual(["promotions", "otp"]);
    expect(sanitizeHiddenTabs(["unread", "attachment"])).toEqual(["unread"]);
    // 下書きタブ（2026-12-19）も同じく非表示にでき、開いていたタブとして読み戻せる
    expect(sanitizeHiddenTabs(["draft"])).toEqual(["draft"]);
    expect(resolveChatTab("draft", [], true)).toBe("draft");
    expect(resolveChatTab("draft", [], true, ["draft"])).toBe("individual");
  });
});

describe("タブの条件を検索画面と同じにした読み替え（2026-12-18）", () => {
  const read = (set: Record<string, unknown>) => sanitizeCustomTabs([{ id: "tab11111", conditionSets: [set] }]);
  it("画面に出ない条件（カテゴリ・スター・重要・グループ宛て・招待・相対の期間・ドメイン）は外し、条件が無くなったセット・タブは消す", () => {
    const t = read({ category: "promotions", isStarred: true, isImportant: false, isGroup: true, isCalendarInvite: true, datePreset: "7d", fromDomain: "example.com", isUnread: true });
    expect(t[0].conditionSets[0]).toEqual({ isUnread: true });
    expect(read({ category: "promotions", datePreset: "7d" })).toEqual([]);
  });
  it("単一の宛先の役割・添付の種類は複数選択の1つに、添付ファイル名の語は対象「添付ファイル名」のキーワードに読み替える", () => {
    expect(read({ recipientRole: "cc", attachmentType: "pdf" })[0].conditionSets[0]).toEqual({ recipientRoles: ["cc"], attachmentTypes: ["pdf"], hasAttachment: true });
    expect(read({ attachmentName: "請求書" })[0].conditionSets[0]).toEqual({ keywordSearch: { keyword: "請求書", targets: ["attachmentName"], mode: "contains" } });
    // キーワードがあるときは、両立しない添付ファイル名の語と2つ目以降のテキスト条件は外す
    const both = read({ textRules: [{ field: "from", mode: "not_contains", keyword: "a" }, { field: "body", mode: "contains", keyword: "b" }], attachmentName: "c" });
    // 差出人はキーワードの対象にないので、条件のまま残す（意味を変えない）
    expect(both[0].conditionSets[0]).toEqual({ textRules: [{ field: "from", mode: "not_contains", keyword: "a" }] });
  });
  it("キーワードの対象は複数：どれかに含む、含まないならどれにも含まない。全部の対象は targets を空にして保存", () => {
    const m = (set: ConditionSet, e: Partial<Email>) => emailMatchesTab(mail("m1", e), { conditionSets: [set] }, ME);
    const two: ConditionSet = { keywordSearch: { keyword: "請求", targets: ["subject", "to"], mode: "contains" } };
    expect(m(two, { subject: "請求書", to: "a@example.com" })).toBe(true);
    expect(m(two, { subject: "x", to: "請求 <a@example.com>" })).toBe(true);
    expect(m(two, { subject: "x", to: "a@example.com" })).toBe(false);
    // 保存されていた差出人は読まない（差出人にだけ語があっても当たらず、残りが無ければ全対象）
    const fromOnly = { keywordSearch: { keyword: "請求", targets: ["subject", "from"], mode: "contains" } } as unknown as ConditionSet;
    expect(m(fromOnly, { subject: "x", from: "請求 <a@example.com>" })).toBe(false);
    expect(sanitizeConditionSet({ keywordSearch: { keyword: "k", mode: "contains", targets: ["from"] } })?.keywordSearch?.targets).toEqual([]);
    const not: ConditionSet = { keywordSearch: { keyword: "請求", targets: ["subject", "to"], mode: "not_contains" } };
    expect(m(not, { subject: "x", to: "請求 <a@example.com>" })).toBe(false);
    expect(m(not, { subject: "x", to: "a@example.com" })).toBe(true);
    const all = sanitizeConditionSet({ keywordSearch: { keyword: "k", mode: "contains", targets: ["recipientName", "recipientAddress", "from", "to", "subject", "body", "attachmentName", "zzz"] } });
    expect(all?.keywordSearch?.targets).toEqual([]);
    expect(sanitizeConditionSet({ keywordSearch: { keyword: "  ", mode: "contains", targets: [] } })).toBeNull();
  });
  it("対象に本文・添付ファイル名（または全部）を含むキーワードは、本文を取ってから判定する", () => {
    expect(tabNeedsContent({ conditionSets: [{ keywordSearch: { keyword: "k", targets: [], mode: "contains" } }] })).toBe(true);
    expect(tabNeedsContent({ conditionSets: [{ keywordSearch: { keyword: "k", targets: ["subject", "to"], mode: "contains" } }] })).toBe(false);
  });
});
