import { describe, it, expect } from "vitest";
import {
  resolveTranslateLang, splitSpace, hasWords, planTranslation, isTimeOnly, subjectWithTranslation, nowrapRuns, mainLang, parseTranslateRequest, azureBatches, parseAzureResponse, alreadyInLang, changedTranslation, monthKey, countChars,
  MAX_TRANSLATE_CHARS, MAX_TRANSLATE_SEGMENTS, AZURE_MAX_ELEMENTS, AZURE_MAX_CHARS, TRANSLATE_LANG_CHOICES, TRANSLATE_MODE_CHOICES,
} from "./translate";

describe("選択肢", () => {
  it("翻訳は 自動・ボタン・オフ、言語はデフォルトが一番上", () => {
    expect(TRANSLATE_MODE_CHOICES.map(c => c.label)).toEqual(["自動で翻訳", "ボタンを押して翻訳", "オフ"]);
    expect(TRANSLATE_LANG_CHOICES[0]).toEqual({ value: "system", label: "デフォルト" });
  });
});

describe("resolveTranslateLang", () => {
  it("選んだ言語はそのまま、デフォルトは端末の言語の先頭から選べるもの", () => {
    expect(resolveTranslateLang("fr", ["ja-JP"])).toBe("fr");
    expect(resolveTranslateLang("system", ["ja-JP", "en"])).toBe("ja");
    expect(resolveTranslateLang(undefined, ["xx", "de-DE"])).toBe("de");
    expect(resolveTranslateLang("bogus", ["pt-BR"])).toBe("pt");
  });
  it("中国語は簡体字・繁体字を分け、Tagalog はフィリピン語。選べるものが無ければ英語", () => {
    expect(resolveTranslateLang(undefined, ["zh-CN"])).toBe("zh-Hans");
    expect(resolveTranslateLang(undefined, ["zh-TW"])).toBe("zh-Hant");
    expect(resolveTranslateLang(undefined, ["zh-Hant-HK"])).toBe("zh-Hant");
    expect(resolveTranslateLang(undefined, ["tl"])).toBe("fil");
    expect(resolveTranslateLang(undefined, ["xx"])).toBe("en");
    expect(resolveTranslateLang(undefined, [])).toBe("en");
  });
});

describe("planTranslation", () => {
  it("前後の空白は送らずに残し、文字の無いまとまりは送らない", () => {
    expect(splitSpace("  Hello\n")).toEqual({ lead: "  ", core: "Hello", trail: "\n" });
    expect(splitSpace("   ")).toEqual({ lead: "   ", core: "", trail: "" });
    expect(hasWords("123 - !")).toBe(false);
    expect(hasWords("こんにちは")).toBe(true);
    const plan = planTranslation([" Hi ", "\n", "42", "Bye"]);
    expect(plan.cores).toEqual(["Hi", "Bye"]);
    expect(plan.apply(["やあ", "さよなら"])).toEqual([" やあ ", "\n", "42", "さよなら"]);
  });
  it("Gmail と同じく、単独行の短い単語・空港コードも訳し、単独行の時刻だけ残す", () => {
    const plan = planTranslation(["NRT", "Gate\nB12\n10:30\nDeparture to HND\n  9:05 PM\nBoarding"]);
    expect(plan.cores).toEqual(["NRT", "Gate\nB12", "Departure to HND", "Boarding"]);
    expect(plan.apply(["成田", "ゲート\nB12", "羽田行き出発", "搭乗"])).toEqual(["成田", "ゲート\nB12\n10:30\n羽田行き出発\n  9:05 PM\n搭乗"]);
    expect(planTranslation(["10:30 AM", "at 10:30", "12:00:00"]).cores).toEqual(["at 10:30"]);
    expect(isTimeOnly("10:30")).toBe(true);
    expect(isTimeOnly("10:30 JST")).toBe(false);
    expect(isTimeOnly("10:3")).toBe(false);
  });
  it("時刻の行が無ければ本文は1つのまとまりのまま（前後の文脈ごと訳す）", () => {
    expect(planTranslation(["Hello\nSee you at 10:30\nBye"]).cores).toEqual(["Hello\nSee you at 10:30\nBye"]);
  });
  it("長い本文・行が多くても固まらない", () => {
    const s = "a\n10:30\n".repeat(20_000);
    const plan = planTranslation([s]);
    expect(plan.cores.length).toBe(20_000);
    expect(plan.apply(plan.cores)).toEqual([s]);
  });
  it("訳が足りないときは元の文のまま", () => {
    expect(planTranslation(["a", "b"]).apply(["A"])).toEqual(["A", "b"]);
  });
  it("長い空白でも固まらない", () => {
    const s = " ".repeat(100_000) + "x" + " ".repeat(100_000);
    expect(splitSpace(s).core).toBe("x");
  });
});

describe("parseTranslateRequest", () => {
  it("形と言語を確かめる", () => {
    expect(parseTranslateRequest({ texts: ["a"], to: "ja" })).toEqual({ texts: ["a"], to: "ja" });
    expect(parseTranslateRequest({ texts: ["a"], to: "xx" })).toBeNull();
    expect(parseTranslateRequest({ texts: [], to: "ja" })).toBeNull();
    expect(parseTranslateRequest({ texts: [1], to: "ja" })).toBeNull();
    expect(parseTranslateRequest(null)).toBeNull();
  });
  it("文字数とまとまりの数の上限（境界値）", () => {
    expect(parseTranslateRequest({ texts: ["a".repeat(MAX_TRANSLATE_CHARS)], to: "ja" })).not.toBeNull();
    expect(parseTranslateRequest({ texts: ["a".repeat(MAX_TRANSLATE_CHARS + 1)], to: "ja" })).toBeNull();
    expect(parseTranslateRequest({ texts: Array(MAX_TRANSLATE_SEGMENTS).fill("a"), to: "ja" })).not.toBeNull();
    expect(parseTranslateRequest({ texts: Array(MAX_TRANSLATE_SEGMENTS + 1).fill("a"), to: "ja" })).toBeNull();
  });
});

describe("azureBatches", () => {
  it("件数と文字数で分け、順は変えない", () => {
    const many = Array.from({ length: AZURE_MAX_ELEMENTS * 2 + 1 }, (_, i) => String(i));
    const b = azureBatches(many);
    expect(b.map(x => x.length)).toEqual([AZURE_MAX_ELEMENTS, AZURE_MAX_ELEMENTS, 1]);
    expect(b.flat()).toEqual(many);
    const big = azureBatches(["a".repeat(AZURE_MAX_CHARS - 1), "bb", "c"]);
    expect(big.map(x => countChars(x))).toEqual([AZURE_MAX_CHARS - 1, 3]);
    expect(azureBatches([])).toEqual([]);
  });
});

describe("parseAzureResponse", () => {
  it("訳と元の言語を取り出し、形が違えば null", () => {
    const ok = [{ detectedLanguage: { language: "en", score: 1 }, translations: [{ text: "やあ", to: "ja" }] }, { translations: [{ text: "x" }] }];
    expect(parseAzureResponse(ok, 2)).toEqual({ texts: ["やあ", "x"], from: ["en", ""] });
    expect(parseAzureResponse(ok, 3)).toBeNull();
    expect(parseAzureResponse([{ translations: [] }], 1)).toBeNull();
    expect(parseAzureResponse({ error: {} }, 1)).toBeNull();
  });
});

describe("alreadyInLang / monthKey", () => {
  it("すべて翻訳先の言語なら訳さない（中国語は字体を分ける）", () => {
    expect(alreadyInLang(["ja", "ja"], "ja")).toBe(true);
    expect(alreadyInLang(["ja", "en"], "ja")).toBe(false);
    expect(alreadyInLang(["pt-PT"], "pt")).toBe(true);
    expect(alreadyInLang(["zh-Hans"], "zh-Hant")).toBe(false);
    expect(alreadyInLang([], "ja")).toBe(false);
  });
  it("月は UTC の年月", () => {
    expect(monthKey(Date.UTC(2026, 11, 31, 23, 59))).toBe("2026-12");
    expect(monthKey(Date.UTC(2027, 0, 1, 0, 0))).toBe("2027-01");
  });
});

describe("subjectWithTranslation", () => {
  it("件名は原文の後ろに括弧付きで訳を並べる（Gmail と同じ）", () => {
    expect(subjectWithTranslation("[re-mail-test] translate layout 2026-12-31", "[re-mail-test] レイアウトを翻訳 2026-12-31"))
      .toBe("[re-mail-test] translate layout 2026-12-31 ([re-mail-test] レイアウトを翻訳 2026-12-31)");
  });
  it("訳が無い・原文と同じなら原文だけ", () => {
    expect(subjectWithTranslation(" Hi ", null)).toBe("Hi");
    expect(subjectWithTranslation("Hi", "  ")).toBe("Hi");
    expect(subjectWithTranslation("2026-12-31", "2026-12-31")).toBe("2026-12-31");
  });
});

describe("nowrapRuns", () => {
  const nowrap = (s: string) => nowrapRuns(s).filter(r => r.nowrap).map(r => r.text);
  it("数字・時刻・日付を改行されないまとまりにする", () => {
    expect(nowrap("出発は午後3時30分、2026-12-31 の 10:30 AM です。料金は1,000円")).toEqual(["午後3時30分", "2026-12-31", "10:30 AM", "1,000円"]);
    expect(nowrap("12月31日 9:05pm")).toEqual(["12月31日", "9:05pm"]);
  });
  it("数字だけ・英単語の頭の am は分けず、つなげると元の文", () => {
    expect(nowrap("Gate 42 at 3 amazing")).toEqual([]);
    const s = "便 NH123 は 10:30 発";
    expect(nowrapRuns(s).map(r => r.text).join("")).toBe(s);
  });
  it("長い数字の並びでも固まらない", () => {
    const s = "1:".repeat(50_000) + "x";
    expect(nowrapRuns(s).map(r => r.text).join("")).toBe(s);
  });
});

describe("mainLang", () => {
  it("文字数がいちばん多い元の言語（見分けられなければ空）", () => {
    expect(mainLang(["a".repeat(40), "b".repeat(30), "c".repeat(50)], ["en", "fr", "en"])).toBe("en");
    expect(mainLang(["a".repeat(40)], [""])).toBe("");
    expect(mainLang(["a".repeat(40)], ["en&x=1"])).toBe("");
  });
});

describe("changedTranslation", () => {
  it("訳が原文とまったく同じなら null（押しても変わらない「原文」ボタンを出さない）", () => {
    expect(changedTranslation(["件名", "本文です"], ["件名", "本文です"])).toBeNull();
    expect(changedTranslation(["", ""], ["", ""])).toBeNull();
  });
  it("1か所でも変われば訳を返す（1文字・空白だけの違いも境界として変わったとみなす）", () => {
    expect(changedTranslation(["Hello", "本文"], ["こんにちは", "本文"])).toEqual(["こんにちは", "本文"]);
    expect(changedTranslation(["a", "b"], ["a", "b "])).toEqual(["a", "b "]);
  });
  it("数が合わなければ null", () => {
    expect(changedTranslation(["a", "b"], ["x"])).toBeNull();
  });
});
