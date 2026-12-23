import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// 2026-12-21 本人指示：選択の印はチェックボックス（複数）とラジオボタン（単一）を左に置くだけにし、右端のチェックは廃止。
// 文字を入れる欄と∨の欄は高さ・丸み・文字の大きさ・余白・背景を共通部品（kit の FIELD_*）で揃える
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const kit = read("app/components/kit.tsx");
const fnBody = (src: string, name: string) => {
  const start = src.indexOf(`export function ${name}`);
  return src.slice(start, src.indexOf("\n}\n", start));
};
const componentFiles = (dir: string): string[] => readdirSync(join(process.cwd(), dir), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? componentFiles(`${dir}/${e.name}`) : e.name.endsWith(".tsx") ? [`${dir}/${e.name}`] : []);
const CHECK_PATH = "M3.5 8.5l3 3 6-7";

describe("選択の印", () => {
  it("チェックの形はチェックボックス（CheckMark）の中だけで、一覧の右端には出さない", () => {
    for (const f of componentFiles("app/components")) {
      const src = read(f);
      const n = src.split(CHECK_PATH).length - 1;
      if (f.endsWith("/kit.tsx")) {
        expect(n).toBe(1);
        expect(fnBody(src, "CheckMark")).toContain(CHECK_PATH);
      } else {
        expect(n, f).toBe(0);
      }
    }
  });
  it("∨で開く一覧（OptionSheet・Select の一覧）は、選んでいるものを左のラジオボタンで示す", () => {
    for (const name of ["OptionSheet", "Select"]) {
      const body = fnBody(kit, name);
      expect(body).toContain("<RadioMark on={on} />");
      expect(body.indexOf("<RadioMark on={on} />")).toBeLessThan(body.indexOf("{o.label}"));
      expect(body).not.toContain("justify-between gap-3");
    }
  });
  it("ラジオの印に「一部」の形は無い（一部だけ当てはまる複数選択はチェックボックスの some）", () => {
    expect(fnBody(kit, "RadioMark")).not.toContain("mixed");
  });
  it("書式のフォント・文字の大きさの一覧も左のラジオボタン", () => {
    const editor = read("app/components/ComposeEditor.tsx");
    expect(editor).toContain("<RadioMark on={currentFont === f.label} />");
    expect(editor).toContain("<RadioMark on={currentSize === s.label} />");
  });
});

describe("入力欄と∨・トグルの要素（2026-12-23 本人指示で全画面を2つの形に統一）", () => {
  const constLine = (name: string) => kit.split("\n").find(l => l.startsWith(`export const ${name} =`)) ?? "";
  it("A：1行の欄・複数行の欄は同じ色・高さ・文字の大きさ・余白（FIELD_BASE）、フォーカスの輪", () => {
    expect(kit).toContain('const FIELD_BASE = "min-w-0 bg-sunken text-base text-fg-2 px-4 min-h-12 rounded-full";');
    for (const name of ["FIELD_SHAPE", "FIELD_BOX"]) expect(constLine(name), name).toContain("${FIELD_BASE}");
    for (const part of ["bg-sunken", "text-base", "text-fg-2", "px-4", "min-h-12", "rounded-3xl", "focus:ring-2"]) expect(constLine("FIELD_AREA")).toContain(part);
  });
  it("B：∨の欄は設定画面の行と同じカード・高さ56px・余白（ROW_CARD・ROW_SIZE を設定画面の行 ROW_BODY と共有）", () => {
    expect(kit).toContain('export const ROW_CARD = "bg-surface rounded-card border border-line";');
    expect(kit).toContain('const ROW_SIZE = "min-h-[56px] px-4";');
    expect(constLine("FIELD_PICK_SHAPE")).toContain("${ROW_CARD} ${ROW_SIZE}");
    expect(kit).toContain("const ROW_BODY = `w-full flex items-center gap-3 ${ROW_SIZE} py-2 text-left`;");
    expect(fnBody(kit, "CollapsibleSection")).toContain("cx(ROW_BODY,");
    expect(fnBody(kit, "CollapsibleSection")).toContain("cx(ROW_CARD,");
    expect(fnBody(kit, "ToggleCard")).toContain("cx(ROW_CARD,");
  });
  it("∨の欄の中身は項目名が左・値が右で、値は1行に切り詰め、項目名は折り返さない", () => {
    const row = fnBody(kit, "PickRowText");
    expect(row).toContain('"flex-shrink-0 whitespace-nowrap text-sm font-medium text-fg"');
    expect(row).toContain('"flex-1 min-w-0 flex items-center gap-2 text-sm text-muted"');
    expect(row).toContain('"min-w-0 truncate"');
    expect(row.indexOf("{label}")).toBeLessThan(row.indexOf("{value}"));
    expect(row.indexOf("{value}")).toBeLessThan(row.indexOf("<ChevronDown"));
    expect(row).not.toContain("break-all");
  });
  it("Select・PickField・DatePicker・MultiPickRow のボタンは FIELD_PICK と PickRowText で、小さい形（size）は無い", () => {
    for (const name of ["Select", "PickField", "DatePicker", "MultiPickRow"]) {
      const body = fnBody(kit, name);
      expect(body, name).toMatch(/className=\{(cx\()?FIELD_PICK\b/);
      expect(body, name).toContain("<PickRowText ");
      expect(body, name).not.toContain("size ===");
    }
    expect(fnBody(kit, "PickField")).not.toContain("heading");
    for (const f of componentFiles("app/components")) {
      const src = read(f);
      expect(src, f).not.toContain('size="field"');
      expect(src, f).not.toContain("heading={");
    }
  });
  it("宛先の種類（To／Cc／Bcc）の∨もほかの∨の欄と同じ形・高さ（幅だけ中身に合わせる）", () => {
    const c = read("app/components/modals/ComposeNewChatModal.tsx");
    const start = c.indexOf("function RoleButton");
    const body = c.slice(start, c.indexOf("\n}\n", start));
    expect(body).toContain("${FIELD_PICK_SHAPE} flex-shrink-0");
    expect(body).toContain('"text-sm font-medium text-fg"');
  });
  it("署名・自動返信の本文の欄は FIELD_AREA", () => {
    const g = read("app/components/modals/GmailAccountSettings.tsx");
    expect(g.split("className={`${FIELD_AREA} resize-y`}").length - 1).toBe(2);
    expect(g).not.toContain("const textarea =");
  });
  it("送信スペースの差出人・宛先・返信元は∨の欄（FIELD_PICK・PickRowText）、件名と本文は入力欄の形", () => {
    const c = read("app/components/Composer.tsx");
    expect(c).not.toContain("COMPOSE_FIELD_FRAME");
    for (const l of ["差出人", "宛先", "返信元"]) expect(c).toContain(`<PickRowText label="${l}"`);
    expect(c.split("${FIELD_PICK}").length - 1).toBe(3);
    expect(c).toContain("className={`${FIELD_INPUT} mb-1.5 placeholder-faint`}");
    expect(c).toContain("min-h-12 px-4 py-1.5 rounded-3xl bg-sunken focus-within:ring-2 focus-within:ring-primary");
    expect(c).not.toContain("min-h-10");
  });
  it("行の中のトグルもカードの行（高さ56px）：フィルターの「Google Chatを除外する」・作成画面の「連絡先のラベルに追加」・タブに表示", () => {
    expect(read("app/components/modals/FilterTool.tsx")).toContain('<ToggleCard title="Google Chatを除外する"');
    expect(read("app/components/modals/ComposeNewChatModal.tsx")).toContain('<ToggleCard className="mx-4 mb-2" title="連絡先のラベルに追加"');
    const t = read("app/components/modals/TabSettings.tsx");
    expect(t.split('<div className="flex pl-4 pr-1 min-h-[56px]">').length - 1).toBe(2);
    expect(t).not.toContain("min-h-11");
  });
});
