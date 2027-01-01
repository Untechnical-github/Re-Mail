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
        // チェックの形は CheckGlyph の1か所（CheckMark とスマホの選択モードのアバターが使う）
        expect(n).toBe(1);
        expect(fnBody(src, "CheckMark")).toContain("<CheckGlyph ");
        expect(fnBody(src, "Avatar")).toContain("<CheckGlyph ");
      } else {
        expect(n, f).toBe(0);
      }
    }
  });
  it("∨で開く一覧（OptionSheet・Select の一覧）は、選んでいるものを左のラジオボタンで示す", () => {
    for (const name of ["OptionSheet", "Select"]) {
      const body = fnBody(kit, name);
      expect(body).toContain("{marks && <RadioMark on={on} />}");
      expect(body.indexOf("<RadioMark on={on} />")).toBeLessThan(body.indexOf("{o.label}"));
      expect(body).not.toContain("justify-between gap-3");
    }
  });
  it("ラジオの印に「一部」の形は無い（一部だけ当てはまる複数選択はチェックボックスの some）", () => {
    expect(fnBody(kit, "RadioMark")).not.toContain("mixed");
  });
});

describe("入力欄と∨・トグルの要素（2026-12-23 本人指示で全画面を2つの形に統一）", () => {
  const constLine = (name: string) => kit.split("\n").find(l => l.startsWith(`export const ${name} =`)) ?? "";
  it("A：1行の欄・複数行の欄は同じ色・高さ・文字の大きさ・余白（FIELD_BASE）、フォーカスの輪", () => {
    expect(kit).toContain('const FIELD_COLOR = "min-w-0 bg-sunken text-base text-fg-2 px-4 min-h-12 disabled:opacity-40";');
    expect(kit).toContain("const FIELD_BASE = `${FIELD_COLOR} rounded-full`;");
    for (const name of ["FIELD_SHAPE", "FIELD_BOX"]) expect(constLine(name), name).toContain("${FIELD_BASE}");
    for (const name of ["FIELD_AREA", "FIELD_AREA_BOX"]) {
      expect(constLine(name), name).toContain("${FIELD_COLOR}");
      expect(constLine(name), name).toContain("rounded-3xl");
    }
    expect(constLine("FIELD_AREA")).toContain("${FIELD_FOCUS}");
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
    // 狭い幅でも1行のまま：値から…で省略し、値が…だけになっても足りないときだけ項目名も…で省略する（並べ替えない）
    expect(row).toContain('cx("shrink-0 max-w-[60%] truncate", ROW_TITLE)');
    expect(row).toContain('"flex-1 min-w-4 flex items-center gap-2", ROW_VALUE');
    expect(row).toContain('"min-w-0 truncate"');
    expect(row.indexOf("{label}")).toBeLessThan(row.indexOf("{value}"));
    expect(row.indexOf("{value}")).toBeLessThan(row.indexOf("<ChevronDown"));
    expect(row).not.toContain("break-all");
  });
  it("Select・PickField・DatePicker のボタンは FIELD_PICK と PickRowText で、小さい形（size）は無い", () => {
    for (const name of ["Select", "PickField", "DatePicker"]) {
      const body = fnBody(kit, name);
      expect(body, name).toMatch(/className=\{(cx\(|hideValue \? FIELD_PICK_COMPACT : )?FIELD_PICK\b/);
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
    expect(body).toContain("className={ROW_TITLE}");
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
    expect(c.split("${FIELD_PICK}").length - 1).toBe(2);
    // 返信元の欄に×は無い（解除は返信元の画面で、選択中の行を押す。2026-12-23 本人指示）
    expect(c).toContain("className={FIELD_PICK}");
    expect(c).not.toContain("返信元を外す");
    expect(c).toContain("className={`${FIELD_INPUT} mb-1.5`}");
    expect(c).toContain("${FIELD_AREA_BOX}");
    expect(c).not.toContain("min-h-10");
  });
  it("行の中のトグルもカードの行（高さ56px）：フィルターの「Google Chatを除外する」・タブに表示", () => {
    expect(read("app/components/modals/FilterTool.tsx")).toContain('<ToggleCard title="Google Chatを除外する"');
    const t = read("app/components/modals/TabSettings.tsx");
    expect(t.split('<div className="flex pl-4 pr-1 min-h-[56px]">').length - 1).toBe(1);
    expect(t.split('<div className="flex pr-1 min-h-[56px]">').length - 1).toBe(1);
    expect(t).not.toContain("min-h-11");
  });
});

describe("選択の行・入力欄の部品の統一（2026-12-23 本人追加指示）", () => {
  const SCREENS = componentFiles("app/components").filter(f => !f.endsWith("/kit.tsx"));
  it("Checkbox・RadioGroup・CheckList・OptionSheet・Select の一覧は共通の選択の行（CHOICE_ROW・CHOICE_TEXT）", () => {
    expect(kit).toContain('export const CHOICE_ROW_BOX = `flex items-center gap-3 ${CHOICE_ROW_MIN} ${CHOICE_ROW_GAP} px-3 py-1 text-base text-fg-2`;');
    for (const name of ["Checkbox", "RadioGroup", "CheckList", "OptionSheet", "Select"]) {
      const body = fnBody(kit, name);
      expect(body, name).toContain("choiceRowClass(marks, ");
      expect(body, name).toContain("className={CHOICE_TEXT}");
    }
    expect(fnBody(kit, "choiceRowClass")).toContain("marks ? CHOICE_ROW :");
  });
  it("画面側で組む選択の行も共通の形（ラベル付け・フィルターのラベル・移動先）", () => {
    expect(read("app/components/modals/shared.tsx")).toContain("className={choiceRowClass(marks, st)}");
    expect(read("app/components/modals/FilterTool.tsx")).toContain("className={choiceRowClass(marks, on)}");
    // アーカイブ・削除・移動の場所の選択は共通の Checkbox をカードで囲まずに並べる（2026-12-25 本人指示）
    const cat = read("app/components/modals/CategorizedActionSelect.tsx");
    expect(cat).toContain("<Checkbox key={key}");
    expect(cat).not.toContain("SettingsGroup");
    expect(cat).not.toContain("choiceRowClass");
    // 画面側に印の無い・印のある行の形を直接書かない（CHOICE_ROW・CHOICE_ROW_BOX は kit の中だけ）
    for (const f of SCREENS) expect(read(f), f).not.toMatch(/\bCHOICE_ROW(_BOX)?\b/);
  });
  it("行の外に印だけを置くチェック・ラジオは押せる範囲が44px（CHOICE_HIT）", () => {
    for (const f of ["ChatList.tsx", "TalkView.tsx", "modals/SearchModal.tsx", "modals/ReplyTargetModal.tsx", "modals/ResetSelect.tsx", "modals/FilterTool.tsx"]) {
      expect(read(`app/components/${f}`), f).toContain("${CHOICE_HIT}");
    }
    expect(kit).toContain('export const CHOICE_HIT = "flex-shrink-0 inline-flex items-center justify-center min-w-tap min-h-tap disabled:opacity-40";');
  });
  it("スイッチの見た目は SwitchMark の1か所で、Toggle はそれを包む", () => {
    expect(fnBody(kit, "Toggle")).toContain("<SwitchMark ");
    expect(fnBody(kit, "Toggle")).not.toContain("translate-x-5");
    for (const f of SCREENS) expect(read(f), f).not.toContain("translate-x-5");
  });
  it("画面側に入力欄の色・丸みを書かない（FIELD_* と FIELD_BOX_INPUT だけ）", () => {
    for (const f of SCREENS) {
      const src = read(f);
      expect(src, f).not.toContain("placeholder:text-faint");
      expect(src, f).not.toContain("placeholder-faint");
      expect(src, f).not.toMatch(/<input[^>]*className="[^"]*bg-transparent/);
    }
  });
  it("見出し付きの入力欄は InputField（ラベルの追加・名前の変更・連絡先のラベルの名前・宛先の検索）", () => {
    expect(read("app/components/modals/LabelAliasSettings.tsx").split("<InputField ").length - 1).toBe(2);
    expect(read("app/components/modals/ContactGroupSettings.tsx")).toContain('<InputField label="ラベルの名前"');
    expect(read("app/components/modals/ComposeNewChatModal.tsx")).toContain('<InputField id="compose-recipient-search" label="宛先"');
  });
  it("狭い幅でも∨の欄を縦に並べ替えない（検索バー・返信元の3列、期間の2列、キーワードの下の2つ）", () => {
    for (const f of ["FindBar.tsx", "modals/ReplyTargetModal.tsx", "modals/AdvancedConditionsEditor.tsx"]) {
      expect(read(`app/components/${f}`), f).not.toContain("grid-cols-1 sm:grid-cols-");
    }
    expect(read("app/components/FindBar.tsx")).toContain('"mt-2 grid grid-cols-3 gap-2"');
  });
});

describe("ラジオボタンとチェックボックスを表示しない設定（showChoiceMarks オフ。2026-12-23 本人指示）", () => {
  const home = read("app/HomePage.tsx");
  it("HomePage が設定を全体に配り、FindBar（メッセージ画面）は印を出したまま", () => {
    expect(home).toContain("<ChoiceMarksContext.Provider value={showsChoiceMarks(state.uiPrefs)}>");
    expect(read("app/components/FindBar.tsx")).toContain("<ChoiceMarksContext.Provider value={true}>");
  });
  it("チャット一覧・メッセージ・検索結果の左のチェックは設定に関わらず印を出す", () => {
    for (const f of ["ChatList.tsx", "TalkView.tsx", "modals/SearchModal.tsx"]) {
      const src = read(`app/components/${f}`);
      expect(src, f).toContain("<CheckMark state={isSel");
      expect(src, f).not.toContain("useChoiceMarks");
    }
  });
  it("オフの行は印を出さず、選んでいる行の背景で示し、文字は text-sm・高さ・余白・角丸は元の∨モーダルと同じ", () => {
    expect(kit).toContain('export const CHOICE_ROW_BOX_PLAIN = `flex items-center gap-3 ${CHOICE_ROW_MIN} ${CHOICE_ROW_GAP} px-3 py-1 text-sm text-fg-2`;');
    expect(fnBody(kit, "choiceRowClass")).toContain('choicePickedBg(state) || "hover:bg-hover"');
    for (const name of ["Checkbox", "RadioGroup", "CheckList", "OptionSheet", "Select"]) {
      const body = fnBody(kit, name);
      expect(body, name).toMatch(/\{marks && <(CheckMark|RadioMark) /);
    }
  });
  it("返信元・リセット・新しいラベル・エイリアスの行もオフのときは印を出さない", () => {
    const reply = read("app/components/modals/ReplyTargetModal.tsx");
    expect(reply).toContain("if (!marks) return (");
    expect(reply).toContain("choicePickedBg(true)");
    const reset = read("app/components/modals/ResetSelect.tsx");
    expect(reset).toContain("const checkbox = marks && (");
    expect(reset).toContain("onAll={(on) => setAll(values, on)}");
    expect(fnBody(kit, "SettingsMultiRow")).toContain("onAll && !marks");
    const shared = read("app/components/modals/shared.tsx");
    expect(shared).toContain("{!noRadio && marks && <RadioMark");
    expect(shared).toContain("{marks && <label aria-hidden=\"true\" htmlFor={id}");
    expect(read("app/components/modals/FilterTool.tsx")).toContain("{marks && <button type=\"button\" role=\"radio\" aria-checked={newLabelSelected}");
  });
});

describe("返信元の解除と値を出さない∨の欄（2026-12-23 本人指示）", () => {
  it("返信元の画面は選択中の行を押すと解除し、選択中は一覧にあっても無くても常に上に出す", () => {
    const m = read("app/components/modals/ReplyTargetModal.tsx");
    expect(m).toContain("if (isCurrent) { clearReplyTarget(); return; }");
    expect(m).toContain(">選択中の返信元<");
    expect(m).toContain("{replyToMessage && (");
    expect(m).toContain('{renderRow(replyToMessage, true, "picked-")}');
    expect(m).not.toContain("selectedOutside");
  });
  it("値を出さない∨の欄は項目名と∨だけで、余白を詰めて320px 幅の3列に収める", () => {
    const pick = fnBody(kit, "PickField");
    expect(pick).toContain("hideValue ? FIELD_PICK_COMPACT : FIELD_PICK");
    expect(pick).toContain('<span className={cx("min-w-0 truncate", ROW_TITLE)}>{label}</span><ChevronDown />');
    expect(kit).toContain("const FIELD_PICK_COMPACT = `w-full min-w-0 ${ROW_CARD} min-h-[56px] px-3 flex items-center justify-between gap-1");
    // 320px：返信元は 320−左右16px×2−間8px×2＝272px÷3≒90px、FindBar は 320−12px×2−8px×2＝280px÷3≒93px。
    // 中身は 余白12px×2＋項目名2文字（16px×2）＋間4px＋∨16px＝76px で収まる
    const fit = (outer: number, pad: number) => (outer - pad * 2 - 8 * 2) / 3;
    const need = 12 * 2 + 16 * 2 + 4 + 16;
    expect(fit(320, 16)).toBeGreaterThanOrEqual(need);
    expect(fit(320, 12)).toBeGreaterThanOrEqual(need);
  });
  it("返信元・メッセージ画面の検索の対象・場所・方向は値を出さない（検索画面は出す）", () => {
    for (const f of ["app/components/modals/ReplyTargetModal.tsx", "app/components/FindBar.tsx"]) {
      const s = read(f);
      for (const l of ["対象", "場所", "方向"]) expect(s).toContain(`<PickField hideValue label="${l}"`);
    }
    expect(read("app/components/modals/SearchModal.tsx")).not.toContain("hideValue");
  });
});

describe("選択の行の高さ（2026-12-23 本人指示：返信元の選択肢の行と同じ）", () => {
  it("最低の高さは 72px（min-h-choice）で、返信元の行（上下8px＋「詳細」の∨56px）と同じ", () => {
    const css = read("app/globals.css");
    expect(css).toContain("--spacing-choice: 4.5rem;");
    expect(4.5 * 16).toBe(8 + 56 + 8);
    expect(kit).toContain('export const CHOICE_ROW_MIN = "min-h-choice";');
    expect(kit).toContain("const ROW_SIZE = \"min-h-[56px] px-4\";");
    const m = read("app/components/modals/ReplyTargetModal.tsx");
    expect(m.match(/\$\{CHOICE_ROW_MIN\} \$\{CHOICE_ROW_GAP\} p-2/g)?.length).toBe(2);
    expect(kit).toContain('export const CHOICE_ROW_GAP = "mb-1 last:mb-0";');
    expect(kit).toContain("${CHOICE_ROW_MIN} ${CHOICE_ROW_GAP} px-4");
  });
  it("印あり・なしの行とも同じ高さ（CHOICE_ROW_BOX・CHOICE_ROW_BOX_PLAIN）で、min-h-tap を使わない", () => {
    for (const name of ["CHOICE_ROW_BOX", "CHOICE_ROW_BOX_PLAIN"]) {
      const line = kit.split("\n").find(l => l.startsWith(`export const ${name} =`)) ?? "";
      expect(line, name).toContain("${CHOICE_ROW_MIN}");
      expect(line, name).not.toContain("min-h-tap");
    }
  });
  it("リセットの分類の行（設定の行の形）も選択の行の高さ", () => {
    const reset = read("app/components/modals/ResetSelect.tsx");
    expect(reset).toContain("<SettingsRow choice ");
    expect(reset).toContain("<SettingsMultiRow choice ");
    expect(kit).toContain("const ROW_BODY_CHOICE = `w-full flex items-center gap-3 ${CHOICE_ROW_MIN} ${CHOICE_ROW_GAP} px-4 py-2 text-left`;");
    expect(fnBody(kit, "SettingsRow")).toContain("const rowBody = choice ? ROW_BODY_CHOICE : ROW_BODY;");
    expect(fnBody(kit, "SettingsMultiRow").match(/choice=\{choice\}/g)?.length).toBe(2);
  });
});

describe("宛先画面の「返信」「全員に返信」（2026-12-24 本人指示）", () => {
  const modal = read("app/components/modals/ComposeNewChatModal.tsx");
  it("単一選択の共通部品（RadioGroup）で、入力欄の上に置く。「返信のしかた」の確認画面は無い", () => {
    expect(modal).toContain('<RadioGroup<ReplyMode | ""> label="返信のしかた"');
    expect(modal.lastIndexOf("{replyModePicker}")).toBeLessThan(modal.lastIndexOf("{searchField}"));
    expect(read("app/HomePage.tsx")).not.toContain('title="返信のしかた"');
    expect(read("app/hooks/useCompose.ts")).not.toContain("宛先はそのまま");
  });
  it("どの画面にも「連絡先のラベルに追加」を出さない（2026-12-24 廃止）", () => {
    expect(modal).not.toContain("連絡先のラベルに追加");
    expect(modal).not.toContain("createWithContactGroup");
  });
});
