import { describe, it, expect } from "vitest";
import { sanitizeUiPrefs, roomHiddenFromMain, INVITE_CARD_CHOICES, MEDIA_CHOICES, DEFAULT_MEDIA, effectiveSwipeMode, compareBySort, sortFactsOf, orderAccountTabs, orderByKeys, reorderKeys, moveTabKey, resolveTheme, resolveLanguage, type SortFacts } from "./uiPrefs";

const f = (o: Partial<SortFacts>): SortFacts => ({ unread: false, starred: false, important: false, draft: false, latest: 0, ...o });

describe("sanitizeUiPrefs", () => {
  it("決まった値だけ残す", () => {
    expect(sanitizeUiPrefs({ chatSort: "unread", theme: "light", fontSize: "large", enterToSend: true, linkPreview: true }))
      .toEqual({ chatSort: "unread", theme: "light", fontSize: "large", enterToSend: true, linkPreview: true });
    expect(sanitizeUiPrefs({ language: "ja" })).toEqual({ language: "ja" });
    expect(sanitizeUiPrefs({ language: "system" })).toEqual({ language: "system" });
    expect(sanitizeUiPrefs({ language: "xx" })).toEqual({});
    expect(sanitizeUiPrefs({ swipeTabs: "kind" })).toEqual({ swipeTabs: "kind" });
    expect(sanitizeUiPrefs({ swipeTabs: "none" })).toEqual({ swipeTabs: "none" });
    expect(sanitizeUiPrefs({ swipeTabs: "both" })).toEqual({});
    expect(sanitizeUiPrefs({ swipeTabs: "nav" })).toEqual({ swipeTabs: "nav" });
    expect(sanitizeUiPrefs({ swipeTabs: "chat", swipeChatRight: "pin", swipeChatLeft: "delete" })).toEqual({ swipeTabs: "chat", swipeChatRight: "pin", swipeChatLeft: "delete" });
    expect(sanitizeUiPrefs({ swipeChatRight: "none", swipeChatLeft: "none", swipeMsgRight: "none", swipeMsgLeft: "none" })).toEqual({ swipeChatRight: "none", swipeChatLeft: "none", swipeMsgRight: "none", swipeMsgLeft: "none" });
    expect(sanitizeUiPrefs({ swipeChatRight: "move", swipeChatLeft: "unread" })).toEqual({});
    // メッセージ画面のジェスチャー（2026-12-23）
    expect(sanitizeUiPrefs({ talkSwipe: "message", swipeMsgRight: "forward", swipeMsgLeft: "labels" })).toEqual({ talkSwipe: "message", swipeMsgRight: "forward", swipeMsgLeft: "labels" });
    expect(sanitizeUiPrefs({ talkSwipe: "none", swipeMsgRight: "delete", swipeMsgLeft: "move" })).toEqual({ talkSwipe: "none", swipeMsgRight: "delete", swipeMsgLeft: "move" });
    expect(sanitizeUiPrefs({ inviteCard: "tap" })).toEqual({ inviteCard: "tap" });
    expect(sanitizeUiPrefs({ inviteCard: "direct" })).toEqual({ inviteCard: "direct" });
    // 廃止した「非表示」の保存分は捨てる（既定の「表示」になる）
    expect(sanitizeUiPrefs({ inviteCard: "hidden" })).toEqual({});
    expect(INVITE_CARD_CHOICES.map(c => c.label)).toEqual(["表示", "ボタンを押して表示"]);
    expect(sanitizeUiPrefs({ media: "tap" })).toEqual({ media: "tap" });
    expect(sanitizeUiPrefs({ media: "direct" })).toEqual({ media: "direct" });
    expect(sanitizeUiPrefs({ media: "hidden" })).toEqual({});
    expect(sanitizeUiPrefs({ media: 1 })).toEqual({});
    expect(MEDIA_CHOICES.map(c => c.label)).toEqual(["表示", "ボタンを押して表示"]);
    expect(DEFAULT_MEDIA).toBe("direct");
    expect(sanitizeUiPrefs({ inviteCard: "modal" })).toEqual({});
    expect(sanitizeUiPrefs({ talkSwipe: "address", swipeMsgRight: "pin", swipeMsgLeft: "unread" })).toEqual({});
    expect(sanitizeUiPrefs({ chatSort: "name", theme: 1, fontSize: "huge", enterToSend: "yes", linkPreview: "on", startupTab: "x", evil: 1 })).toEqual({});
    expect(sanitizeUiPrefs(null)).toEqual({});
    expect(sanitizeUiPrefs([1])).toEqual({});
  });
  it("リストは文字列だけ・重なりなし・上限まで", () => {
    expect(sanitizeUiPrefs({ accountTabOrder: ["a", "a", 1, "", "b"] }).accountTabOrder).toEqual(["a", "b"]);
    expect(sanitizeUiPrefs({ hiddenAccountTabs: Array.from({ length: 300 }, (_, i) => `k${i}`) }).hiddenAccountTabs).toHaveLength(256);
  });
  it("廃止した個人チャットに表示（hideFromPersonal）は読まない", () => {
    expect(sanitizeUiPrefs({ hideFromPersonal: ["group", "otp"] })).toEqual({});
  });
  it("メインでも表示（hiddenFromMain）は下段のタブのキーだけ残し、256件まで", () => {
    expect(sanitizeUiPrefs({ hiddenFromMain: ["otp", "unreplied", "draft", "custom:abcd1234", "label:me@example.com:Label_12", "contact:me%40example.com:abc123", "individual", "inbox", 1, "otp"] }).hiddenFromMain)
      .toEqual(["otp", "unreplied", "draft", "custom:abcd1234", "label:me@example.com:Label_12", "contact:me%40example.com:abc123"]);
    expect(sanitizeUiPrefs({ hiddenFromMain: Array.from({ length: 300 }, () => "otp") }).hiddenFromMain).toEqual(["otp"]);
  });
  it("メインに出さないチャット（roomHiddenFromMain）：全メールが当たるときだけ隠す", () => {
    const m = (k: string, e: string) => (k === "otp" ? e.startsWith("o") : false);
    expect(roomHiddenFromMain(["o1", "o2"], ["otp"], m)).toBe(true);
    expect(roomHiddenFromMain(["o1", "x"], ["otp"], m)).toBe(false);
    expect(roomHiddenFromMain([], ["otp"], m)).toBe(false);
    expect(roomHiddenFromMain(["o1"], [], m)).toBe(false);
  });
  it("差出人の非表示はアカウントとアドレスの組だけ・小文字で残す", () => {
    expect(sanitizeUiPrefs({ hiddenSenderAddresses: ["Me@Example.com Me+Shop@Example.com", "me@example.com me+shop@example.com", "bad", "a@example.com", 1] }).hiddenSenderAddresses)
      .toEqual(["me@example.com me+shop@example.com"]);
  });
  it("チャットの行の下書きの数（chatDraftCount）は真偽値だけ残す", () => {
    expect(sanitizeUiPrefs({ chatDraftCount: true })).toEqual({ chatDraftCount: true });
    expect(sanitizeUiPrefs({ chatDraftCount: false })).toEqual({ chatDraftCount: false });
    expect(sanitizeUiPrefs({ chatDraftCount: "on" })).toEqual({});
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
  it("下書き優先は下書きのあるチャットが先、同じ組は新しい順", () => {
    const d = f({ latest: 10, draft: true });
    expect([a, b, d].sort((x, y) => compareBySort("draft", x, y))).toEqual([d, b, a]);
    expect(sortFactsOf([], true).draft).toBe(true);
  });
  it("印はゴミ箱・迷惑メールのものを数えない", () => {
    const facts = sortFactsOf([
      { labelIds: ["UNREAD", "TRASH"], date: "2026-12-01T00:00:00Z" },
      { labelIds: ["STARRED"], date: "2026-11-01T00:00:00Z" },
    ]);
    expect(facts).toMatchObject({ unread: false, starred: true, important: false, latest: Date.parse("2026-12-01T00:00:00Z") });
    expect(sortFactsOf([])).toEqual({ unread: false, starred: false, important: false, draft: false, latest: 0 });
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

describe("種類のタブの並び（ドラッグで入れ替え）", () => {
  it("保存した順、無いものは後ろに元の順", () => {
    const kinds = [["individual", "個人"], ["group", "グループ"], ["otp", "OTP"]] as const;
    expect(orderByKeys(kinds, ([k]) => k, ["otp", "individual"]).map(([k]) => k)).toEqual(["otp", "individual", "group"]);
    expect(orderByKeys(kinds, ([k]) => k).map(([k]) => k)).toEqual(["individual", "group", "otp"]);
  });
  it("ドラッグの行き先へ移す（範囲外・同じ位置はそのまま）", () => {
    expect(reorderKeys(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(reorderKeys(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(reorderKeys(["a", "b"], 1, 1)).toEqual(["a", "b"]);
    expect(reorderKeys(["a", "b"], 0, 5)).toEqual(["a", "b"]);
    expect(reorderKeys(["a", "b"], -1, 0)).toEqual(["a", "b"]);
  });
  it("種類のタブのキーだけ残す", () => {
    expect(sanitizeUiPrefs({ kindTabOrder: ["otp", "individual", "custom:abcd1234", "label:me@example.com:Label_12", "inbox", "otp", "attachment", 1] }).kindTabOrder)
      .toEqual(["otp", "individual", "custom:abcd1234", "label:me@example.com:Label_12"]);
  });
  it("コンタクトのラベルごとのタブの並びも残し、壊れた値は捨てる", () => {
    expect(sanitizeUiPrefs({ kindTabOrder: ["contact:me%40example.com:abc123", "contact:me%40example.com:bad/id", "contact::x", "individual"] }).kindTabOrder)
      .toEqual(["contact:me%40example.com:abc123", "individual"]);
  });
});

describe("テーマ", () => {
  it("自動は端末の明るさに合わせる", () => {
    expect(resolveTheme("auto", true)).toBe("light");
    expect(resolveTheme("auto", false)).toBe("dark");
    expect(resolveTheme(undefined, true)).toBe("light");
    expect(resolveTheme(undefined, false)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
  });
});

describe("起動時のタブ（廃止）", () => {
  it("以前の startupTab は残っていても捨てる", () => {
    expect(sanitizeUiPrefs({ startupTab: "main", theme: "light" })).toEqual({ theme: "light" });
  });
});

describe("effectiveSwipeMode（横スライドの動作）", () => {
  it("未設定はアドレスタブ", () => {
    expect(effectiveSwipeMode(undefined, true)).toBe("address");
    expect(effectiveSwipeMode(undefined, false)).toBe("address");
  });
  it("ナビゲーションバーは新しいUIだけ。もともとのUIでは何もしない", () => {
    expect(effectiveSwipeMode("nav", true)).toBe("nav");
    expect(effectiveSwipeMode("nav", false)).toBe("none");
  });
  it("ほかの動作は画面の形によらずそのまま", () => {
    for (const m of ["address", "kind", "chat", "none"] as const) {
      expect(effectiveSwipeMode(m, false)).toBe(m);
      expect(effectiveSwipeMode(m, true)).toBe(m);
    }
  });
});

describe("resolveLanguage", () => {
  it("選んだ言語はそのまま", () => {
    expect(resolveLanguage("ja", ["en-US"])).toBe("ja");
  });
  it("デフォルト・未設定はシステムの言語の先頭から対応するものを選ぶ", () => {
    expect(resolveLanguage("system", ["en-US", "ja-JP"])).toBe("ja");
    expect(resolveLanguage(undefined, ["JA"])).toBe("ja");
  });
  it("対応する言語が無い・空なら日本語", () => {
    expect(resolveLanguage("system", ["fr-FR"])).toBe("ja");
    expect(resolveLanguage("system", [])).toBe("ja");
    expect(resolveLanguage(undefined)).toBe("ja");
  });
});

describe("翻訳の設定", () => {
  it("自動・ボタンと選べる言語だけを残す（オフ・デフォルトは保存しない）", () => {
    expect(sanitizeUiPrefs({ translate: "auto", translateLang: "fr" })).toEqual({ translate: "auto", translateLang: "fr" });
    expect(sanitizeUiPrefs({ translate: "button" })).toEqual({ translate: "button" });
    expect(sanitizeUiPrefs({ translate: "off", translateLang: "system" })).toEqual({});
    expect(sanitizeUiPrefs({ translate: true, translateLang: "xx" })).toEqual({});
  });
});
