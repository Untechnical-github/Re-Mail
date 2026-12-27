// 画面の案内文と括弧書きを消す（2026-12-27 本人指示）。画面・フックは単体で動かせないため、ソースを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NOTIFY_STATUS_TEXT } from "./notifyClient";
import * as recipients from "./composeRecipients";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
// コメントを除いたソース（コメントの括弧書きは対象外）
const code = (rel: string) => read(rel).split("\n").filter(l => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join("\n");

describe("設定の説明文・注記", () => {
  it("設定のグループの下の説明（footer の文）と行の説明（desc の文）を出さない", () => {
    for (const f of ["app/components/modals/SettingsModal.tsx", "app/components/modals/TabSettings.tsx", "app/components/modals/GmailAccountSettings.tsx", "app/components/modals/ResetSelect.tsx", "app/components/modals/LabelAliasSettings.tsx"]) {
      const src = code(f);
      expect(src, f).not.toMatch(/footer="[^"]*[ぁ-ん]/);
      expect(src, f).not.toMatch(/desc="[^"]*[ぁ-ん]/);
    }
    const s = code("app/components/modals/SettingsModal.tsx");
    for (const old of ["だけ使えます", "だけ選べます", "この端末だけの設定です", "（メイン）", "のメールにだけ使われます"]) expect(s).not.toContain(old);
  });
  it("入力欄・∨の欄・開閉の見出しに注記の口を持たない", () => {
    const kit = read("app/components/kit.tsx");
    expect(kit).not.toContain("footnote");
    expect(kit).not.toContain("FIELD_NOTE");
    expect(kit).toContain("export function CollapsibleSection({ title, icon,");
  });
  it("リセットの項目の名前に括弧書きを付けない", () => {
    const labels = [...read("app/lib/prefsReset.ts").matchAll(/label: "([^"]*)"/g)].map(m => m[1]);
    expect(labels.length).toBeGreaterThan(20);
    for (const label of labels) expect(label).not.toMatch(/[（(]/);
  });
});

describe("宛先の種類", () => {
  it("To／Cc／Bcc の説明を持たず、選択肢は短い名前だけ", () => {
    expect("ROLE_HINTS" in recipients).toBe(false);
    expect("ROLE_LABELS" in recipients).toBe(false);
    expect(recipients.ROLE_SHORT).toEqual({ to: "To", cc: "Cc", bcc: "Bcc" });
  });
});

describe("エラー文は必要最低限", () => {
  it("通知の使えない理由は、次の行動の案内・括弧書きを付けない", () => {
    for (const [k, v] of Object.entries(NOTIFY_STATUS_TEXT)) {
      if (k === "ready") { expect(v).toBe(""); continue; }
      expect(v).not.toMatch(/[（(。]|してください/);
    }
  });
  it("フィルター・連絡先のラベル・Gmail の設定の失敗は、何ができなかったかだけを伝える", () => {
    for (const f of ["app/components/modals/FilterTool.tsx", "app/hooks/useContactGroups.ts", "app/hooks/useGmailSettings.ts", "app/hooks/useNotifications.ts", "app/components/modals/ContactGroupSettings.tsx", "app/components/modals/ComposeNewChatModal.tsx"]) {
      const src = code(f);
      for (const old of ["もう一度お試し", "時間をおいて", "純正 Gmail で", "純正の Google コンタクトで", "確かめてください"]) expect(src, `${f}: ${old}`).not.toContain(old);
    }
  });
});

describe("件数の添え書き・グレーアウトの理由・プレースホルダーの案内", () => {
  it("検索・返信元・移動の画面に件数の添え書きを出さない", () => {
    expect(code("app/components/modals/SearchModal.tsx")).not.toContain("件)</div>");
    expect(code("app/components/modals/SearchModal.tsx")).not.toContain("もっと見る（他");
    expect(code("app/components/modals/ReplyTargetModal.tsx")).not.toMatch(/検索結果 \(|さらに表示（残り|語を足して絞り込んで/);
    expect(code("app/components/modals/CategorizedActionSelect.tsx")).not.toMatch(/移動する \(|次へ \(/);
    expect(code("app/components/modals/FilterTool.tsx")).not.toContain("件（全");
  });
  it("選べない・押せない理由を文で出さない", () => {
    expect(code("app/components/modals/SearchModal.tsx")).not.toContain("を選んでいる間は");
    expect(code("app/components/modals/ReplyTargetModal.tsx")).not.toContain("は選べません");
    expect(code("app/components/modals/FilterTool.tsx")).not.toMatch(/"条件を入れてください"|"実行する処理を選んでください"|ここでは削除だけできます/);
    expect(code("app/components/modals/TabSettings.tsx")).not.toMatch(/（新しいUIだけ）|（アドレスが2つ以上のときだけ）|個までです/);
  });
  it("プレースホルダーに使い方の案内を書かない", () => {
    for (const f of ["app/components/FindBar.tsx", "app/components/modals/AdvancedConditionsEditor.tsx", "app/components/modals/FilterTool.tsx", "app/components/modals/SearchModal.tsx", "app/components/modals/ReplyTargetModal.tsx", "app/components/modals/ComposeNewChatModal.tsx", "app/components/modals/ContactGroupSettings.tsx", "app/components/modals/TabEdit.tsx"]) {
      expect(code(f), f).not.toMatch(/placeholder="[^"]*(\.\.\.|…|（|、|入力してください)/);
    }
  });
});

describe("メッセージ画面・入力欄・通知文", () => {
  it("フックの通知文は、何ができなかったかだけを伝える（次の行動の案内・括弧書きを付けない）", () => {
    const hooks = ["useSend", "useGmailLabels", "useAccounts", "useConfigs", "useMailboxActions", "useCompose", "useGmailDraftInbound", "useDrafts", "useChatArchive", "useMailSync", "useEmailModals"];
    for (const h of hooks) {
      const src = code(`app/hooks/${h}.ts`);
      for (const old of ["もう一度お試し", "時間をおいて", "純正 Gmail で", "本文は入力欄に残っています", "通信状況を確認", "少し待ってから"]) expect(src, `${h}: ${old}`).not.toContain(old);
    }
  });
  it("入力欄のエラーに括弧書きを付けない", () => {
    const src = code("app/lib/composeEditor.ts");
    for (const m of src.matchAll(/onError\(([^;]*)\)/g)) expect(m[1]).not.toMatch(/[（(]/);
  });
  it("入力欄の差出人・宛先・返信元に「押すと〜」のツールチップと括弧書きを出さない。送る前に伝えることは残す（絶対ルール2）", () => {
    const src = code("app/components/Composer.tsx");
    expect(src).not.toContain('title="押すと');
    expect(src).not.toContain("押すと返信元を");
    expect(src).not.toContain("なし（新しいメール）");
    expect(src).toContain("{computed.sendFrom.cannotSendFrom} からは送信できないため、{computed.sendFrom.address} から送信されます");
    expect(src).toContain("件名を変えると別のスレッドになることがあります");
  });
  it("タブの名前・検索のタブの選択肢に括弧書きを添えない", () => {
    expect(code("app/lib/searchTab.ts")).not.toContain("（非表示）");
    expect(code("app/lib/contactTabs.ts")).not.toContain("（");
    expect(code("app/lib/labelTabs.ts")).not.toContain("（");
  });
  it("チャット未選択の画面に案内文を出さない", () => {
    expect(code("app/components/TalkView.tsx")).not.toContain("チャットを選択してください");
  });
});
