import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createOverlayStack, selectUsesModal } from "./uiKit";

const kit = readFileSync("app/components/kit.tsx", "utf8");
const fnBody = (name: string): string => {
  const i = kit.indexOf(`export function ${name}`);
  const j = kit.indexOf("\nexport ", i + 1);
  return kit.slice(i, j < 0 ? undefined : j);
};

describe("モーダルの上のモーダル（重なりの順番）", () => {
  it("いちばん上の1枚だけを閉じ、下のモーダルは残る", () => {
    const st = createOverlayStack<string>();
    st.push("search");
    st.push("select");
    expect(st.top()).toBe("select");
    st.remove("select"); // 上の × ・Esc・戻るキー
    expect(st.top()).toBe("search");
    expect(st.size()).toBe(1);
  });
  it("上のモーダルをさらに開閉しても、下の順番は変わらない。同じものを2回外しても害はない", () => {
    const st = createOverlayStack<string>();
    st.push("settings"); st.push("tab"); st.push("date");
    st.remove("date"); st.remove("date");
    expect(st.top()).toBe("tab");
    st.remove("tab");
    expect(st.top()).toBe("settings");
  });
  it("閉じる順が逆でも（下を先に取り除いても）、残りの順番は保たれる", () => {
    const st = createOverlayStack<string>();
    st.push("a"); st.push("b"); st.push("c");
    st.remove("b");
    expect(st.top()).toBe("c");
    st.remove("c");
    expect(st.top()).toBe("a");
  });
});

describe("∨の選択肢と日付選択の出し方", () => {
  it("設定・検索などシートの中では、画面の大きさによらずモーダルの上のモーダル（シートの外は今まで通り）", () => {
    expect(selectUsesModal(true)).toBe(true);
    expect(selectUsesModal(false)).toBe(false);
  });
  it("上のモーダルは body の直下に出す（変形した祖先の中の fixed がずれる不具合の対策）", () => {
    expect(kit).toMatch(/portal && typeof document !== "undefined" \? createPortal\(sheet, document\.body\)/);
    expect(fnBody("OptionSheet")).toMatch(/<Sheet [^>]*\bportal\b/);
    expect(fnBody("DatePicker")).toMatch(/<Sheet [^>]*\bportal\b/);
    expect(fnBody("Select")).toMatch(/<Sheet [^>]*\bportal\b/);
  });
  it("上のモーダルの × はそのモーダルだけを閉じる（全体を閉じる closeAll を使わない）", () => {
    for (const name of ["OptionSheet", "DatePicker"]) {
      const body = fnBody(name);
      expect(body).toMatch(/<SheetHeader title=\{label\} onClose=\{(onClose|close)\}/);
      expect(body).not.toContain("useSubSheetNav");
    }
    expect(fnBody("Select")).not.toContain("useSubSheetNav");
  });
  it("シートの中の選択（検索の「すべて」「含む」など）は OptionSheet を使う", () => {
    expect(fnBody("Select")).toMatch(/open && modal && <OptionSheet/);
  });
  it("複数選択の∨（検索のアドレス、タブの受け取ったアドレス）も、行の中に開かず body 直下のモーダルの上のモーダルにする", () => {
    const body = fnBody("MultiPickRow");
    expect(body).toMatch(/<Sheet [^>]*\bportal\b/);
    expect(body).toMatch(/<SheetHeader title=\{label\} onClose=\{close\}/);
    expect(body).not.toContain("useSubSheetNav");
    const search = readFileSync("app/components/modals/SearchModal.tsx", "utf8");
    // 検索のアドレス・タブなどは 2026-12-16 から見出しの下の∨（PickField。同じモーダルの上のモーダル）
    expect(search).toContain('<PickField label="アドレス"');
    const pick = fnBody("PickField");
    expect(pick).toMatch(/<Sheet [^>]*\bportal\b/);
    expect(pick).toMatch(/<SheetHeader title=\{label\} onClose=\{close\}/);
    expect(pick).not.toContain("useSubSheetNav");
    // 検索のラベルの条件は 2026-12-16 に廃止（タブの条件で選ぶ）
    expect(search).not.toContain('<MultiPickRow label="ラベル"');
    expect(search).not.toContain("expandRow");
    expect(readFileSync("app/components/modals/AdvancedConditionsEditor.tsx", "utf8")).toContain('<MultiPickRow label="受け取ったアドレス"');
  });
});
