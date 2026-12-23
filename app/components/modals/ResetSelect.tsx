import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { changedPrefItems, prefsResetPatch } from "../../lib/prefsReset";
import { ariaChecked } from "../../lib/uiKit";
import { Button, CHOICE_HIT, CheckMark, SettingsGroup, SettingsMultiRow, SettingsRow, SheetFooter, SheetPage, choicePickedBg, useChoiceMarks } from "../kit";

// リセット（チャットのピン留め・名前変更と、Re:Mail の表示の設定を元に戻す）の項目選び（README §14.6。設定の最後の「リセット」から入る、設定の中の1画面）。
// 全アカウントのチャットが対象。メッセージのスター（Gmail のスター）は対象にしない。リセットしたら、← と同じく前の画面に戻る。
// 2026-12-22 本人指示：ピン留め・名前変更の行ごとに、左のチェックボックス（押すと全部選ぶ／全部外す）と、それ以外を押すと∨のモーダルで中身を選ぶ形（SettingsMultiRow）。設定の行は∨のモーダルなしで、チェックボックスだけで全部選ぶ（22:55 本人指示）。
// 選択の行の印を出さない設定（showChoiceMarks オフ）では左のチェックボックスを出さず、行の背景で全部（bg-active）・一部（弱い色）を示す。
// 設定の行は押すと全部選ぶ／全部外す、ピン留め・名前の変更は∨のモーダルの先頭の「すべて選ぶ」の行で全部選ぶ（2026-12-23 本人指示）
type Category = { cat: string; title: string; items: { value: string; label: string }[] };

export function ResetSelect({ app, onBack }: { app: MailAppHook; onBack: () => void }) {
  const { pinnedChats, nameChangedChats } = app.computed;
  // 選んだ項目（"pin:chat:<room>" / "name:chat:<room>"〔executeResetSelection の形〕・"setting:pref:<id>"〔lib/prefsReset.ts〕）。この画面の中だけで持つ
  const [selected, setSelected] = useState<string[]>([]);
  const chatItems = (cat: string, rooms: string[]) => rooms.map(c => ({ value: `${cat}:chat:${c}`, label: app.actions.roomDisplayName(c) }));
  const categories: Category[] = [
    { cat: "pin", title: "ピン留め", items: chatItems("pin", pinnedChats) },
    { cat: "name", title: "名前の変更", items: chatItems("name", nameChangedChats) },
    { cat: "setting", title: "設定", items: changedPrefItems(app.state.uiPrefs).map(p => ({ value: `setting:pref:${p.id}`, label: p.label })) },
  ];
  // 今ある項目のうち選んでいるもの（リセットなどで消えた項目は数えない）
  const picked = categories.flatMap(c => c.items.map(i => i.value)).filter(v => selected.includes(v));
  const toggle = (k: string) => setSelected(prev => (prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k]));
  const marks = useChoiceMarks();
  const setAll = (values: string[], on: boolean) => setSelected(prev => (on ? [...new Set([...prev, ...values])] : prev.filter(x => !values.includes(x))));

  const reset = () => {
    const prefIds = picked.filter(k => k.startsWith("setting:pref:")).map(k => k.slice("setting:pref:".length));
    if (prefIds.length > 0) app.actions.setUiPrefs(prefsResetPatch(prefIds));
    app.actions.executeResetSelection(picked.filter(k => !k.startsWith("setting:")));
    onBack();
  };

  return (
    <SheetPage title="リセット" onBack={onBack} footer={
      <SheetFooter>
        <Button variant="danger" disabled={picked.length === 0} onClick={reset}>リセット</Button>
      </SheetFooter>
    }>
      <SettingsGroup footer="ピン留め・名前の変更は全アカウントのチャットが対象です（メッセージのスターは Gmail のスターなので、対象外です）。設定は、既定から変えた Re:Mail の表示の設定が対象で、既定に戻します（アカウントごとの設定・Gmail の設定・この端末だけの設定・通知は対象外です）">
        {categories.map(({ cat, title, items }) => {
          const values = items.map(i => i.value);
          const n = values.filter(v => selected.includes(v)).length;
          const empty = values.length === 0;
          const state = !empty && n === values.length ? "all" : n > 0 ? "some" : "none";
          const checkbox = marks && (
            <button type="button" role="checkbox" aria-checked={ariaChecked(state)} aria-label={`${title}をすべて選ぶ`} disabled={empty}
              onClick={() => setAll(values, state !== "all")} className={`${CHOICE_HIT} pl-3`}>
              <CheckMark state={state} />
            </button>
          );
          // 設定は∨のモーダルなし（2026-12-22 22:55 本人指示）：チェックボックスか行を押すと全部選ぶ／全部外す
          if (cat === "setting") return (
            <div key={cat} className="flex items-stretch">
              {checkbox}
              <div className="flex-1 min-w-0"><SettingsRow choice title={title} desc={empty ? "対象はありません" : `${values.length}件`} indicator="none" disabled={empty} onClick={() => setAll(values, state !== "all")}
                className={marks ? undefined : choicePickedBg(state)} /></div>
            </div>
          );
          return (
            <SettingsMultiRow choice key={cat} title={title} desc={empty ? "対象はありません" : `${values.length}件`} label={title} emptyText="選択なし"
              options={items} picked={selected} onToggle={toggle} disabled={empty}
              lead={checkbox || undefined} className={marks ? undefined : choicePickedBg(state)} onAll={(on) => setAll(values, on)} />
          );
        })}
      </SettingsGroup>
    </SheetPage>
  );
}
