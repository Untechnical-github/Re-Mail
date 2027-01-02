import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { extractUiTexts } from "./uiText.testutil";
import { ARIA_ONLY, EXCLUDED, INTERNAL, NOTICES } from "./uiTextRegistry.testutil";

// 画面の日本語の文字列を全部見つけられるようにする（2026-12-31 本人指示）。コードから構造で抜き出した文字列と登録簿を照合し、
// 分類されていない文字列が増えたとき・登録簿にある文字列がコードから消えたとき・分類が変わったときに落ちる
const occurrences = extractUiTexts(join(process.cwd(), "app"));
const codeTexts = new Set(occurrences.map(o => o.text));
const noticeParts = NOTICES.flatMap(g => g.items.flatMap(i => i.parts));
const lists: [string, readonly string[]][] = [["NOTICES", noticeParts], ["EXCLUDED", EXCLUDED], ["ARIA_ONLY", ARIA_ONLY], ["INTERNAL", INTERNAL]];

describe("画面の日本語の文字列の登録簿", () => {
  it("抜き出しは文字列・JSX の文字・テンプレートの固定部分・Service Worker の中身を拾い、コメントは拾わない", () => {
    expect(codeTexts.has("秒後に送信します")).toBe(true);
    expect(codeTexts.has("この下書きは別の場所でも変更されました")).toBe(true);
    expect(codeTexts.has("新着メールがあります")).toBe(true);
    expect(occurrences.some(o => o.file === "sw.js/route.ts" && o.text.includes("use strict"))).toBe(false);
    expect(occurrences.every(o => !o.file.endsWith(".test.ts") && !o.file.endsWith(".testutil.ts"))).toBe(true);
  });

  it("コードの日本語の文字列は、どれも登録簿のちょうど1つの分類に入っている", () => {
    const where = new Map<string, string[]>();
    for (const [name, list] of lists) for (const t of list) where.set(t, [...(where.get(t) || []), name]);
    const unclassified = [...codeTexts].filter(t => !where.has(t));
    const duplicated = [...where].filter(([, names]) => names.length > 1).map(([t, names]) => `${t}: ${names.join("・")}`);
    expect(unclassified, "未分類").toEqual([]);
    expect(duplicated, "2か所以上に登録").toEqual([]);
  });

  it("登録簿の文字列は、どれもコードにある", () => {
    const missing = lists.flatMap(([name, list]) => list.filter(t => !codeTexts.has(t)).map(t => `${name}: ${t}`));
    expect(missing).toEqual([]);
  });

  it("読み上げ専用の文字列は、どの出現も読み上げ専用の属性の中", () => {
    const aria = new Set(ARIA_ONLY);
    const shown = occurrences.filter(o => aria.has(o.text) && !o.ariaOnly).map(o => `${o.file}:${o.line} ${o.text}`);
    expect(shown).toEqual([]);
  });

  it("内部用の文字列は JSX の文字として画面に書かれていない", () => {
    const internal = new Set(INTERNAL);
    expect(occurrences.filter(o => internal.has(o.text) && o.jsxText).map(o => `${o.file}:${o.line} ${o.text}`)).toEqual([]);
  });

  it("通知文の一覧の行は重ならず、どの行にもコードの文字列がある", () => {
    const items = NOTICES.flatMap(g => g.items);
    expect(new Set(items.map(i => i.text)).size).toBe(items.length);
    expect(new Set(NOTICES.map(g => g.group)).size).toBe(NOTICES.length);
    expect(items.filter(i => i.parts.length === 0)).toEqual([]);
  });

  it("分類ごとの件数（増減は登録簿と一緒にここも直す）", () => {
    expect({
      notices: NOTICES.reduce((n, g) => n + g.items.length, 0),
      noticeParts: noticeParts.length,
      excluded: EXCLUDED.length,
      ariaOnly: ARIA_ONLY.length,
      internal: INTERNAL.length,
      codeTexts: codeTexts.size,
    }).toEqual({ notices: 128, noticeParts: 165, excluded: 557, ariaOnly: 41, internal: 27, codeTexts: 790 });
  });
});
