import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// UI刷新：見た目のある OS 標準部品（select・checkbox・radio・date・range）を使わず、components/kit.tsx の内製部品を使う
// （文字入力・ファイル選択・数の入力・スクロールバーは例外）
const NATIVE = /<select[\s>]|<option[\s>]|<datalist|type=["'](checkbox|radio|date|datetime-local|time|month|week|range|color)["']/;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return p.endsWith(".tsx") && !p.endsWith(".test.tsx") ? [p] : [];
  });

describe("OS 標準の選択部品を使わない", () => {
  it("app 以下の .tsx に select・checkbox・radio・date・range が無い", () => {
    const hits = walk(join(__dirname, "..")).filter((p) => NATIVE.test(readFileSync(p, "utf8").split("\n").filter(l => !l.trim().startsWith("//")).join("\n")));
    expect(hits).toEqual([]);
  });
});
