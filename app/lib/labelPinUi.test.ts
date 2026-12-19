import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 2026-12-20 本人指示：ラベルの画面を差出人の選択と同じ部品に、「作成して付ける」を廃止して「適用」で作る、メッセージのピン留めを復活
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const fnBody = (src: string, name: string) => src.slice(src.indexOf(`export function ${name}`), src.indexOf("\n}\n", src.indexOf(`export function ${name}`)));

describe("ラベルの画面", () => {
  it("ラベルの行と新しいラベルの入力は差出人の選択と同じ RadioMark を使い、四角のチェック・色の印・作成ボタンは無い", () => {
    const shared = read("app/components/modals/shared.tsx");
    for (const name of ["LabelChoiceList", "NewLabelInput"]) {
      const body = fnBody(shared, name);
      expect(body).toContain("<RadioMark");
      expect(body).not.toContain("CheckMark");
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

describe("メッセージのピン留め", () => {
  it("メッセージのアクションバーにピン留め／ピン解除があり、確認なしで pinMessages を呼ぶ", () => {
    const ui = read("app/components/ui.tsx");
    expect(ui).toContain('msgsPinned ? "ピン解除" : "ピン留め"');
    const actions = read("app/hooks/useMailboxActions.ts");
    expect(actions).toContain('targetMode === "msg" && (act === "pin" || act === "unpin")');
    expect(actions).toContain('pinMessages(targets, act === "pin")');
  });
  it("トークにピン留めの帯と吹き出しの印がある", () => {
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain("computed.pinnedMsgsInChat");
    expect(talk).toContain('title="ピン留め"');
  });
});
