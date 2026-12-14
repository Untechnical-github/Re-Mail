import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contrastRatio, over, parseColor, type Rgb } from "./colorContrast";

const c = (s: string): Rgb => {
  const v = parseColor(s);
  if (!v) throw new Error(`色を読めない: ${s}`);
  return v;
};

describe("colorContrast", () => {
  it("白と黒は 21、同じ色は 1", () => {
    expect(contrastRatio(c("#000"), c("#FFFFFF"))).toBeCloseTo(21, 5);
    expect(contrastRatio(c("#777777"), c("#777777"))).toBeCloseTo(1, 5);
  });
  it("rgb() の空白区切り・カンマ区切り・透明度を読む", () => {
    expect(parseColor("rgb(255 255 255 / 0.08)")).toEqual({ r: 255, g: 255, b: 255, a: 0.08 });
    expect(parseColor("rgb(1, 2, 3)")).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseColor("rgb(1 2 3 / 50%)")?.a).toBe(0.5);
    expect(parseColor("red")).toBeNull();
    expect(parseColor("#12")).toBeNull();
  });
  it("半透明は背景に重ねて測る", () => {
    expect(over({ r: 255, g: 255, b: 255, a: 0.5 }, { r: 0, g: 0, b: 0, a: 1 })).toEqual({ r: 127.5, g: 127.5, b: 127.5, a: 1 });
  });
});

// ---- globals.css のトークン：ダーク（:root）とライト（html[data-theme="light"]）の読める組み合わせ ----
const css = readFileSync(join(__dirname, "..", "globals.css"), "utf8");
const block = (head: string): Record<string, string> => {
  const start = css.indexOf(head);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--rm-[\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
};
const dark = block(":root {");
const light = { ...dark, ...block('html[data-theme="light"]') };

const THEMES: [string, Record<string, string>][] = [["ダーク", dark], ["ライト", light]];
// [文字, 背景, 最低比, 説明]
const PAIRS: [string, string, number, string][] = [
  ["--rm-fg", "--rm-app", 7, "本文"],
  ["--rm-fg", "--rm-surface", 7, "一覧の本文"],
  ["--rm-fg-2", "--rm-app", 7, "名前"],
  ["--rm-fg-3", "--rm-surface", 4.5, "一覧の抜粋（未読）"],
  ["--rm-muted", "--rm-app", 4.5, "補足の文字"],
  ["--rm-muted", "--rm-surface", 4.5, "一覧の補足の文字"],
  ["--rm-muted", "--rm-sunken", 4.5, "入力欄の上の補足"],
  ["--rm-faint", "--rm-app", 3, "時刻・placeholder（大きな補足）"],
  ["--rm-faint", "--rm-surface", 3, "一覧の時刻"],
  ["--rm-faint", "--rm-sunken", 3, "入力欄の placeholder"],
  ["--rm-on-primary", "--rm-primary", 3, "紫のボタンの文字（太字）"],
  ["--rm-on-primary", "--rm-primary-strong", 4.5, "紫のボタン（押下）の文字"],
  ["--rm-primary", "--rm-app", 3, "紫の文字・アイコン"],
  ["--rm-primary", "--rm-surface", 3, "一覧の紫のアイコン"],
  ["--rm-danger-fg", "--rm-app", 4.5, "危険の文字"],
  ["--rm-danger-fg", "--rm-surface", 4.5, "一覧の危険の文字"],
  ["--rm-pin", "--rm-surface", 3, "ピンの印"],
  ["--rm-fg", "--rm-bubble", 7, "相手の吹き出し"],
  ["--rm-fg", "--rm-hover", 7, "ホバー中の文字"],
  ["--rm-fg", "--rm-active", 7, "選択中の文字"],
  ["--rm-muted", "--rm-hover", 4.5, "ホバー中の補足"],
  ["--rm-fg", "--rm-control", 4.5, "つまみ・チップの上の文字"],
];

describe.each(THEMES)("テーマのコントラスト（%s）", (_name, t) => {
  it.each(PAIRS)("%s ／ %s は %s 以上（%s）", (fg, bg, min) => {
    expect(contrastRatio(c(t[fg]), c(t[bg]))).toBeGreaterThanOrEqual(min);
  });
});
