import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 2027-01-02 本人指示：フィルターに条件の OR を入れ、タブの条件の見せ方をそろえる（kit の AddPillButton・ConditionList を共通に使う）
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const filter = read("app/components/modals/FilterTool.tsx");
const tab = read("app/components/modals/TabEdit.tsx");
const editor = read("app/components/modals/AdvancedConditionsEditor.tsx");

describe("フィルターとタブの条件（OR）", () => {
  it("フィルター：サイズの見出しを出さず、条件の一覧と＋（条件・キーワード）は共通部品", () => {
    expect(filter).not.toContain(">サイズ</div>");
    expect(filter).toContain("<ConditionList ");
    expect(filter).toContain('<AddPillButton label="条件を追加"');
    expect(filter).toContain('<AddPillButton label="キーワードを追加"');
    expect(filter).toContain("conditionPartsToQuery(");
    expect(filter).not.toMatch(/parseGmailFilter\(/);
  });
  it("フィルター：＋はサイズ・Google Chatを除外するの上", () => {
    const plus = filter.indexOf('<AddPillButton label="条件を追加"');
    expect(plus).toBeGreaterThan(0);
    expect(filter.indexOf("<SizeAndChatsFields", plus)).toBeGreaterThan(plus);
  });
  it("タブ：「条件セット」の文言・追加ボタン・展開見出しをやめ、フィルターと同じ＋と条件の一覧", () => {
    for (const src of [tab, editor]) {
      expect(src).not.toMatch(/"(この)?条件セット(を追加|を削除)?"/);
    }
    expect(tab).toContain("<ConditionList ");
    expect(tab).toContain('<AddPillButton label="条件を追加"');
    expect(tab).not.toContain("CollapsibleSection");
  });
  it("＋は中央寄せ、条件は同時に1つだけ開く（開いている番号を1つだけ持つ）", () => {
    const kit = read("app/components/kit.tsx");
    const pill = kit.slice(kit.indexOf("export function AddPillButton"), kit.indexOf("export function ConditionList"));
    expect(pill).toContain("justify-center");
    expect(kit).toMatch(/open: number \| null/);
    expect(tab).toContain("setOpen(sets.length)");
    expect(filter).toContain("setOpenPart(parts.length)");
  });
  it("タブ：キーワードの＋（検索・フィルターと同じ AddPillButton）は含む／含まないの下、アドレスの上（2027-01-02）", () => {
    const form = editor.slice(editor.indexOf("export function TabConditionForm"));
    const plus = form.indexOf('<AddPillButton label="キーワードを追加"');
    expect(plus).toBeGreaterThan(form.indexOf("<SearchKeywordBlock "));
    expect(form.indexOf('label="アドレス"')).toBeGreaterThan(plus);
    expect(form).toContain("disabled={!canAdd}");
  });
});
