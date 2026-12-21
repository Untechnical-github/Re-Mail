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

describe("入力欄と∨の欄", () => {
  it("1行の欄・∨の欄・複数行の欄は同じ高さ・文字の大きさ・余白・背景（FIELD_BASE）から作る", () => {
    expect(kit).toContain('const FIELD_BASE = "min-w-0 bg-sunken text-base text-fg-2 px-4 min-h-12 rounded-full";');
    for (const name of ["FIELD_SHAPE", "FIELD_BOX", "FIELD_PICK_SHAPE"]) {
      const line = kit.split("\n").find(l => l.startsWith(`export const ${name} =`)) ?? "";
      expect(line, name).toContain("${FIELD_BASE}");
    }
    const area = kit.split("\n").find(l => l.startsWith("export const FIELD_AREA =")) ?? "";
    for (const part of ["bg-sunken", "text-base", "text-fg-2", "px-4", "min-h-12"]) expect(area).toContain(part);
  });
  it("Select・PickField・DatePicker・MultiPickRow のボタンは FIELD_PICK で、小さい形（size）は無い", () => {
    for (const name of ["Select", "PickField", "DatePicker", "MultiPickRow"]) {
      const body = fnBody(kit, name);
      expect(body, name).toMatch(/className=\{(cx\()?FIELD_PICK\b/);
      expect(body, name).not.toContain("size ===");
      expect(body, name).not.toContain("text-sm");
    }
    for (const f of componentFiles("app/components")) expect(read(f), f).not.toContain('size="field"');
  });
  it("宛先の種類（To／Cc／Bcc）の∨もほかの∨の欄と同じ形", () => {
    const c = read("app/components/modals/ComposeNewChatModal.tsx");
    const start = c.indexOf("function RoleButton");
    expect(c.slice(start, c.indexOf("\n}\n", start))).toContain("FIELD_PICK_SHAPE");
  });
  it("署名・自動返信の本文の欄は FIELD_AREA", () => {
    const g = read("app/components/modals/GmailAccountSettings.tsx");
    expect(g.split("className={`${FIELD_AREA} resize-y`}").length - 1).toBe(2);
    expect(g).not.toContain("const textarea =");
  });
  it("送信スペースの送信元・送信先・返信元の∨と件名の欄は同じ枠・文字の大きさ（COMPOSE_FIELD_FRAME）", () => {
    const c = read("app/components/Composer.tsx");
    expect(c.split("${COMPOSE_FIELD_FRAME}").length - 1).toBe(4);
    expect(c).not.toContain("text-xs mb-1.5 border border-line");
  });
});
