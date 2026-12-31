import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BOX_DISPLAY_LABELS } from "./visibleBoxes";
import { HIDEABLE_TAB_LABELS } from "./customTabs";
import { BUILTIN_SEARCH_TABS } from "./searchTab";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// 2026-12-22 16:24 本人指示：設定画面のグレーアウト・ラベルごとのトグル・名前の変更
describe("設定画面（2026-12-22 16:24）", () => {
  const s = read("app/components/modals/SettingsModal.tsx");
  const message = s.slice(s.indexOf("function MessageSettings"), s.indexOf("function LabelBandToggles"));
  const tabs = read("app/components/modals/TabSettings.tsx");

  it("ホーム：右へ・左へスライドは隠さず、ジェスチャーがチャットの操作でないときはグレーアウト", () => {
    const swipe = tabs.slice(tabs.indexOf("function SwipeSettings"), tabs.indexOf("export function AddressTabSettings"));
    expect(swipe).not.toContain('mode === "chat" &&');
    expect(swipe.match(/disabled=\{mode !== "chat"\}/g)?.length).toBe(2);
  });

  it("ホーム：上段のタブバー・下段のタブバー、下段のタブバーのスター付きはスター", () => {
    expect(tabs).toContain('title="上段のタブバー"');
    expect(tabs).toContain('title="下段のタブバー" onClick={onKindTabs}');
    expect(tabs).toContain('{ key: "starred", label: "スター", hideable');
    expect(s).toContain('<SheetPage title="上段のタブバー"');
    expect(s).toContain('<SheetPage title="下段のタブバー"');
    expect(HIDEABLE_TAB_LABELS.starred).toBe("スター");
    expect(BUILTIN_SEARCH_TABS.find(([v]) => v === "starred")?.[1]).toBe("スター");
    expect(read("app/components/ChatList.tsx")).toContain('["starred", "スター"]');
  });

  // 2026-12-22 17:50 本人指示：条件で使えない設定は非表示ではなくグレーアウト（固定バーのラベルごとのトグルだけは例外で出さないまま）
  it("ホーム：上段のタブバーはアドレスのタブが1つのとき隠さずグレーアウト", () => {
    const home = tabs.slice(tabs.indexOf("export function TabSettings"), tabs.indexOf("function SwipeSettings"));
    expect(home).not.toContain("tabs.length > 1 && (");
    expect(home).toContain("disabled={tabs.length <= 1} onClick={onAddressTabs}");
  });

  it("ジェスチャー：アドレスが1つのとき「上段のタブバーを切り替える」もグレーアウト", () => {
    expect(tabs).toContain('o.value === "address" && singleAddress ?');
    expect(tabs).toContain("(app.state.accountTabs as AccountTab[]).length <= 1");
  });

  it("メッセージ：固定バー（スター・重要・ラベル）。ラベルをオンにしたら下にラベルごとのトグル", () => {
    expect(message).toContain('<SettingsGroup title="固定バー"');
    expect(message).not.toContain('title="メッセージ画面の帯"');
    expect(message).toContain('title="重要" checked={bands.important}');
    expect(message).toContain("{bands.labels && <LabelBandToggles app={app} />}");
    const toggles = s.slice(s.indexOf("function LabelBandToggles"), s.indexOf("function SearchSettings"));
    expect(toggles).toContain("checked={!hidden.includes(t.value)}");
    expect(toggles).toContain("hiddenBandLabels: on ? hidden.filter(k => k !== t.value) : [...hidden, t.value]");
  });

  it("メッセージ：スクロールで隠すの固定バーは、固定バーのどれも有効でないときはグレーアウト", () => {
    expect(message).toContain("const anyBand = bands.starred || bands.important || bands.labels;");
    expect(message).toMatch(/title="固定バー"\n\s*checked=\{talkHide\.bands\} disabled=\{!anyBand\}/);
    expect(message).not.toContain('title="帯"');
  });

  it("メッセージ：受信トレイ以外のメール（表示／ボタンを押して表示／非表示）・HTMLメールの画像（表示／ボタンを押して表示／非表示）", () => {
    expect(message).toContain('<SettingsGroup title="受信トレイ以外のメール"');
    expect(message).not.toContain('title="アーカイブ・迷惑メール・ゴミ箱の表示"');
    expect(BOX_DISPLAY_LABELS).toEqual({ show: "表示", button: "ボタンを押して表示", hidden: "非表示" });
    expect(message).not.toContain('<SettingsGroup title="HTMLメールの画像"');
    expect(message).not.toContain('<SettingsGroup title="メールの本文"');
    const view = message.slice(message.indexOf('<SettingsGroup title="メールの表示"'));
    const at = ['title="メールの本文"', 'title="HTMLメールの画像"', 'title="予定カード"', 'title="画像と動画"'].map(t => view.indexOf(t));
    expect(at[0]).toBeGreaterThan(0);
    expect(at[1]).toBeGreaterThan(at[0]);
    expect(at[2]).toBeGreaterThan(at[1]);
    expect(at[3]).toBeGreaterThan(at[2]);
    expect(at[3]).toBeLessThan(view.indexOf("MAIL_META_CHOICES.map"));
    expect(at[3]).toBeLessThan(view.indexOf('title="リンクプレビュー"'));
    expect(message).not.toContain('title="予定カードの表示"');
    expect(message).toContain('title="HTMLメールの画像" value=');
    expect(message).toContain('options={[{ value: "ask", label: "ボタンを押して表示" }, { value: "always", label: "表示" }, { value: "never", label: "非表示" }]}');
    expect(message).not.toContain("外部の画像\" value");
  });
});
