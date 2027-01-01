// 画面の日本語の文字列を、コードの構造（TypeScript の AST）から全部抜き出す（2026-12-31 本人指示。uiText.test.ts で登録簿と照合する）。
// 対象は app/ 配下の本番コード（テスト・testutil・__fixtures__ を除く）。文字列リテラル・JSX の文字・テンプレート文字列の固定部分を拾い、
// コメントは拾わない。Service Worker のように文字列で持つスクリプトは、その中身もスクリプトとして読んで拾う
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// 日本語の文字（ひらがな・カタカナ・漢字・全角の記号）を1つでも含むもの
const JAPANESE = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/;

// 中身をスクリプトとして読む文字列（ファイル → 変数名）
const EMBEDDED_SCRIPTS: Record<string, string> = { "sw.js/route.ts": "SW_SOURCE" };

// 画面に出さず読み上げにだけ使う、部品の属性（部品名.属性名）。aria-* と iframe の title はどの要素でも読み上げ専用
export const ARIA_ONLY_PROPS: readonly string[] = [
  "Sheet.label", "StepSheet.label", "PaneResizer.label", "Toggle.label", "RadioGroup.label", "CheckList.label", "InputField.inputLabel",
];

export type UiTextOccurrence = { file: string; line: number; text: string; jsxText: boolean; ariaOnly: boolean };

function productionFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "__fixtures__") productionFiles(p, out); continue; }
    if (!/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name) || /\.testutil\.ts$/.test(e.name)) continue;
    out.push(p);
  }
  return out;
}

// その文字列が、読み上げ専用の属性の値の中にあるか（関数の中に入ったら、画面に出す処理かもしれないので違う）
function inAriaOnlyAttribute(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) {
      const name = p.name.getText();
      const tag = p.parent.parent.tagName.getText();
      return name.startsWith("aria-") || (tag === "iframe" && name === "title") || ARIA_ONLY_PROPS.includes(`${tag}.${name}`);
    }
    if (ts.isFunctionLike(p) || ts.isJsxElement(p) || ts.isStatement(p)) return false;
  }
  return false;
}

// JSX の文字は、改行をまたぐと行ごとに前後の空白を取って空白1つでつなぐ（React の描き方と同じ）
const jsxTextValue = (raw: string) => raw.split("\n").map(s => s.trim()).filter(Boolean).join(" ");

function collect(source: string, fileName: string, file: string, kind: ts.ScriptKind, out: UiTextOccurrence[], accept: (text: string) => boolean, lineOffset = 0): void {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const embeddedVar = EMBEDDED_SCRIPTS[file];
  const visit = (n: ts.Node): void => {
    let text: string | undefined;
    let jsxText = false;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) text = n.text;
    else if (ts.isJsxText(n)) { text = jsxTextValue(n.text); jsxText = true; }
    const line = lineOffset + sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    if (text !== undefined && embeddedVar && lineOffset === 0 && ts.isVariableDeclaration(n.parent) && n.parent.name.getText(sf) === embeddedVar) {
      collect(text, `${fileName}#${embeddedVar}.js`, file, ts.ScriptKind.JS, out, accept, line - 1);
      return;
    }
    if (text !== undefined && accept(text)) out.push({ file, line, text, jsxText, ariaOnly: inAriaOnlyAttribute(n) });
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// root（リポジトリの app/）の本番コードの日本語の文字列を、出てくる場所ごとに返す
export function extractUiTexts(root: string, accept: (text: string) => boolean = t => JAPANESE.test(t)): UiTextOccurrence[] {
  const out: UiTextOccurrence[] = [];
  for (const path of productionFiles(root).sort()) {
    const file = relative(root, path).split("\\").join("/");
    collect(readFileSync(path, "utf8"), path, file, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS, out, accept);
  }
  return out;
}
