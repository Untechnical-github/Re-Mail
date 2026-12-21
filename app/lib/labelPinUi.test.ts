import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 2026-12-20 本人指示：ラベルの画面を差出人の選択と同じ部品に（印は 2026-12-21 に複数選択のチェックボックスへ）、「作成して付ける」を廃止して「適用」で作る、メッセージのピン留めは同日に完全廃止
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const fnBody = (src: string, name: string) => src.slice(src.indexOf(`export function ${name}`), src.indexOf("\n}\n", src.indexOf(`export function ${name}`)));

describe("ラベルの画面", () => {
  it("ラベルの行と新しいラベルの入力は複数選択なので左のチェックボックス（CheckMark）を使い、ラジオ・色の印・作成ボタンは無い", () => {
    const shared = read("app/components/modals/shared.tsx");
    for (const name of ["LabelChoiceList", "NewLabelInput"]) {
      const body = fnBody(shared, name);
      expect(body).toContain("<CheckMark");
      expect(body).not.toContain("RadioMark");
      expect(body).not.toContain("LabelDot");
    }
    expect(fnBody(shared, "NewLabelInput")).not.toContain("<button");
    expect(read("app/components/modals/LabelEditModal.tsx")).not.toContain(": \"作成して付ける\"");
    expect(shared).not.toContain("\"作成して付ける\"");
  });
  it("「適用」で名前を打ったラベルを作ってから付ける", () => {
    const editor = read("app/components/modals/LabelEditModal.tsx");
    const apply = editor.slice(editor.indexOf("const apply = async"));
    expect(apply.indexOf("createLabel(")).toBeGreaterThan(-1);
    expect(apply.indexOf("createLabel(")).toBeLessThan(apply.indexOf("applyLabelsToIds("));
  });
});

describe("メッセージのピン留め（2026-12-20 02:10 本人指示で完全に廃止）", () => {
  it("メッセージのアクションバー・トーク・保存のどこにも無い", () => {
    const ui = read("app/components/ui.tsx");
    expect(ui).not.toContain("msgsPinned");
    expect(ui).not.toContain("isMessagePinned");
    expect(read("app/hooks/useMailboxActions.ts")).not.toContain("pinMessages");
    expect(read("app/hooks/useMailApp.ts")).not.toContain("pinnedMessageIds");
    const talk = read("app/components/TalkView.tsx");
    expect(talk).not.toContain("pinnedMsgsInChat");
    expect(talk).not.toContain('title="ピン留め"');
    expect(read("app/lib/syncedSettings.ts")).not.toContain("pinnedMessageIds:");
  });
});
