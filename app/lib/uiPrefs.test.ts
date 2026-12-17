import { describe, it, expect } from "vitest";
import { roomHiddenFromPersonal, startupAccountTab, sanitizeUiPrefs, compareBySort, sortFactsOf, orderAccountTabs, moveTabKey, resolveTheme, type SortFacts } from "./uiPrefs";

const f = (o: Partial<SortFacts>): SortFacts => ({ unread: false, starred: false, important: false, latest: 0, ...o });

describe("sanitizeUiPrefs", () => {
  it("決まった値だけ残す", () => {
    expect(sanitizeUiPrefs({ chatSort: "unread", theme: "light", fontSize: "large", enterToSend: true, linkPreview: true, startupTab: "main" }))
      .toEqual({ chatSort: "unread", theme: "light", fontSize: "large", enterToSend: true, linkPreview: true, startupTab: "main" });
    expect(sanitizeUiPrefs({ swipeTabs: "kind" })).toEqual({ swipeTabs: "kind" });
    expect(sanitizeUiPrefs({ swipeTabs: "none" })).toEqual({ swipeTabs: "none" });
    expect(sanitizeUiPrefs({ swipeTabs: "both" })).toEqual({});
    expect(sanitizeUiPrefs({ chatSort: "name", theme: 1, fontSize: "huge", enterToSend: "yes", linkPreview: "on", startupTab: "x", evil: 1 })).toEqual({});
    expect(sanitizeUiPrefs(null)).toEqual({});
    expect(sanitizeUiPrefs([1])).toEqual({});
  });
  it("リストは文字列だけ・重なりなし・上限まで", () => {
    expect(sanitizeUiPrefs({ accountTabOrder: ["a", "a", 1, "", "b"] }).accountTabOrder).toEqual(["a", "b"]);
    expect(sanitizeUiPrefs({ hiddenAccountTabs: Array.from({ length: 300 }, (_, i) => `k${i}`) }).hiddenAccountTabs).toHaveLength(256);
  });
  it("個人チャットに出さない種類は決まったキーだけ", () => {
    expect(sanitizeUiPrefs({ hideFromPersonal: ["group", "otp", "custom:abcd1234", "custom:X", "inbox"] }).hideFromPersonal).toEqual(["group", "otp", "custom:abcd1234"]);
    expect(sanitizeUiPrefs({ hideFromPersonal: ["unread", "attachment"] }).hideFromPersonal).toEqual(["unread", "attachment"]);
  });
  it("送信元の非表示はアカウントとアドレスの組だけ・小文字で残す", () => {
    expect(sanitizeUiPrefs({ hiddenSenderAddresses: ["Me@Example.com Me+Shop@Example.com", "me@example.com me+shop@example.com", "bad", "a@example.com", 1] }).hiddenSenderAddresses)
      .toEqual(["me@example.com me+shop@example.com"]);
  });
  it("廃止したアカウントの色は読まない", () => {
    expect(sanitizeUiPrefs({ accountColors: { "me@example.com": "#3BA55D" } })).toEqual({});
  });
});

describe("並び順", () => {
  const a = f({ latest: 100 }), b = f({ latest: 200, unread: true }), c = f({ latest: 50, starred: true, important: true });
  const sorted = (sort: Parameters<typeof compareBySort>[0]) => [a, b, c].sort((x, y) => compareBySort(sort, x, y));
  it("日時優先（既定）は新しい順", () => expect(sorted("date")).toEqual([b, a, c]));
  it("未読優先は未読が先、同じ組は新しい順", () => expect(sorted("unread")).toEqual([b, a, c]));
  it("スター付き優先", () => expect(sorted("starred")).toEqual([c, b, a]));
  it("重要ラベル優先", () => expect(sorted("important")).toEqual([c, b, a]));
  it("印はゴミ箱・迷惑メールのものを数えない", () => {
    const facts = sortFactsOf([
      { labelIds: ["UNREAD", "TRASH"], date: "2026-12-01T00:00:00Z" },
      { labelIds: ["STARRED"], date: "2026-11-01T00:00:00Z" },
    ]);
    expect(facts).toMatchObject({ unread: false, starred: true, important: false, latest: Date.parse("2026-12-01T00:00:00Z") });
    expect(sortFactsOf([])).toEqual({ unread: false, starred: false, important: false, latest: 0 });
    expect(sortFactsOf([{ labelIds: [], date: "bad" }]).latest).toBe(0);
  });
});

describe("アドレスのタブ", () => {
  const tabs = [{ key: "a" }, { key: "b" }, { key: "c" }];
  it("保存した順、無いものは後ろに元の順", () => {
    expect(orderAccountTabs(tabs, ["c", "a"]).map(t => t.key)).toEqual(["c", "a", "b"]);
    expect(orderAccountTabs(tabs, ["zzz"]).map(t => t.key)).toEqual(["a", "b", "c"]);
  });
  it("隠す。全部隠れるなら隠さない", () => {
    expect(orderAccountTabs(tabs, [], ["b"]).map(t => t.key)).toEqual(["a", "c"]);
    expect(orderAccountTabs(tabs, [], ["a", "b", "c"]).map(t => t.key)).toEqual(["a", "b", "c"]);
  });
  it("上下に動かす（端では動かない）", () => {
    expect(moveTabKey(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveTabKey(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveTabKey(["a", "b", "c"], "x", 1)).toEqual(["a", "b", "c"]);
  });
});

describe("テーマ", () => {
  it("自動は端末の明るさに合わせる", () => {
    expect(resolveTheme("auto", true)).toBe("light");
    expect(resolveTheme("auto", false)).toBe("dark");
    expect(resolveTheme(undefined, true)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
  });
});

describe("起動時のタブ", () => {
  it("前回（既定）・すべて・メインのアドレス。起動のあとに選んだら選んだタブ", () => {
    expect(startupAccountTab(undefined, "a@example.com b@example.com", "a@example.com", false)).toBe("a@example.com b@example.com");
    expect(startupAccountTab("last", "x", "a@example.com", false)).toBe("x");
    expect(startupAccountTab("all", "x", "a@example.com", false)).toBe("all");
    expect(startupAccountTab("main", "x", "A@Example.com", false)).toBe("a@example.com a@example.com");
    expect(startupAccountTab("main", "x", "", false)).toBe("x");
    expect(startupAccountTab("all", "x", "a@example.com", true)).toBe("x");
  });
});

describe("個人チャットに出さない種類", () => {
  const isPromo = (k: string, e: { tags: string[] }) => e.tags.includes(k);
  it("表示中のメールがすべて出さない種類なら隠す", () => {
    expect(roomHiddenFromPersonal([{ tags: ["promotions"] }, { tags: ["promotions", "starred"] }], ["promotions"], isPromo)).toBe(true);
  });
  it("1通でも当たらないメールがあれば出す（グループ全員あてではないメールなど）", () => {
    expect(roomHiddenFromPersonal([{ tags: ["group"] }, { tags: [] }], ["group"], isPromo)).toBe(false);
  });
  it("設定が無い・メールが無いなら出す", () => {
    expect(roomHiddenFromPersonal([{ tags: ["group"] }], [], isPromo)).toBe(false);
    expect(roomHiddenFromPersonal([], ["group"], isPromo)).toBe(false);
  });
});
