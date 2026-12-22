import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { customTabName, CUSTOM_TAB_NAME_MAX_CHARS, MAX_CUSTOM_TABS, type CustomTab } from "../../lib/customTabs";
import { EMPTY_ADVANCED, MAX_ADVANCED_SETS, cleanConditionSet, hasAdvanced, type AdvancedCriteria, type AdvancedSet } from "../../lib/advancedConditions";
import { ConditionSetList, TabConditionForm } from "./AdvancedConditionsEditor";
import { Button, InputField, SheetFooter, SubSheet } from "../kit";

// タブの追加・編集（README §14.3。設定の「タブ」の下段（種類）のタブ一覧から、新たにモーダルを出して開く。2026-12-18 本人指示。
// 以前は設定の中の画面で、一覧画面もあった。追加したタブは下段のタブ一覧にほかのタブと同じように並び、右側の編集・削除ボタンから扱う）：
// 条件に合うメールを含むチャットだけを出す、表示専用のタブを足す・直す。条件は検索画面と同じUI（AdvancedConditionsEditor の TabConditionForm）。
// Gmail のフィルターとは別もので、メールは動かさない。
// タブの名前はほかの画面と同じ見出し付きの入力欄（kit の InputField。2026-12-22 本人指示）。
// 条件セットの追加は、このモーダルの中で下に展開する（2026-12-22 本人指示。フィルターの条件と同じ CollapsibleSection。閉じても入力は保持し、
// 「追加」を押さずに保存しても入力中のセットを含める）。条件セットの編集は、このモーダルの上に別のモーダルを出して行う（2026-12-18 本人指示）。
// 条件モーダルの×・←・背景・端末の戻るでは条件モーダルだけを閉じ（入力は捨てる）、下のタブのモーダルは残る。
// タブのモーダルの×・背景・端末の戻るでこのモーダルだけを閉じる（下の設定は残る。フィルターの追加・編集と同じ closeSelfOnly）。
// 編集中の値はこの部品が持つ（閉じたら捨てる）
export function TabEditModal({ app, tab, onClose }: { app: MailAppHook; tab: CustomTab | null; onClose: () => void }) {
  const [value, setValue] = useState<AdvancedCriteria>(() => tab ? { conditionSets: tab.conditionSets.map(s => ({ ...s })) } : EMPTY_ADVANCED);
  // 手で付けた名前（空なら条件から自動で付ける。2026-12-18）
  const [name, setName] = useState(tab?.name || "");
  // 条件モーダルで編集しているセット（null は閉じている）と、その入力中の値
  const [setIndex, setSetIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<AdvancedSet>({});
  // 下に展開した「条件セットを追加」が開いているかと、その入力中の値（空の語などを落としたもの＝pending）
  const [adding, setAdding] = useState(false);
  const [newSet, setNewSet] = useState<AdvancedSet>({});
  const pending = cleanConditionSet(newSet);
  const withPending: AdvancedCriteria = pending && value.conditionSets.length < MAX_ADVANCED_SETS ? { conditionSets: [...value.conditionSets, pending] } : value;
  const [saveFailed, setSaveFailed] = useState(false);
  // 受け取ったアドレスの選択肢：ログインしている全アカウントの自分のアドレス（タブはアカウントをまたぐ）
  const myEmail = app.auth?.session?.user?.email || "";
  const accounts = [myEmail, ...(app.state.linkedAccounts || [])].filter(Boolean);
  const ownOptions: string[] = [...new Set(accounts.flatMap(a => app.actions.ownAddressesFor(a) as string[]))];

  const save = () => {
    const conditions = { ...withPending, name: name.trim() || undefined };
    const ok = tab === null ? app.actions.addTab(conditions) : app.actions.editTab(tab.id, conditions);
    if (ok) onClose(); else setSaveFailed(true);
  };
  const openSet = (i: number) => {
    setDraft({ ...value.conditionSets[i] });
    setSetIndex(i);
  };
  // 展開した欄の「追加」：入力中のセットを一覧に入れ、欄を空にして閉じる
  const addPending = () => {
    if (!pending || value.conditionSets.length >= MAX_ADVANCED_SETS) return;
    setValue({ conditionSets: [...value.conditionSets, pending] });
    setNewSet({});
    setAdding(false);
    setSaveFailed(false);
  };
  // 決定：入力中の空の語などを落として一覧に入れる（何も無くなったセットは消す）
  const commitSet = () => {
    const s = cleanConditionSet(draft);
    const sets = [...value.conditionSets];
    if (setIndex !== null) { if (s) sets[setIndex] = s; else sets.splice(setIndex, 1); }
    setValue({ conditionSets: sets });
    setSaveFailed(false);
    setSetIndex(null);
  };

  return (
    <>
      <SubSheet open onClose={onClose} closeSelfOnly label={tab === null ? "タブを追加" : "タブを編集"} z="z-[65]"
        footer={
          <SheetFooter>
            <Button onClick={save} disabled={!hasAdvanced(withPending)}>保存</Button>
          </SheetFooter>
        }>
        <div>
          <InputField label="タブの名前" value={name} maxLength={CUSTOM_TAB_NAME_MAX_CHARS} onChange={setName} footnote="空にすると条件から自動で付けます"
            placeholder={hasAdvanced(withPending) ? customTabName(withPending) : "（条件を入れてください）"} />
          <ConditionSetList sets={value.conditionSets} max={MAX_ADVANCED_SETS} onEdit={openSet}
            onDelete={(i) => setValue({ conditionSets: value.conditionSets.filter((_, j) => j !== i) })}
            adding={adding} onToggleAdd={() => setAdding(v => !v)}
            addForm={<>
              <TabConditionForm value={newSet} onChange={(v) => { setNewSet(v); setSaveFailed(false); }} ownAddressOptions={ownOptions} />
              <div className="flex justify-end">
                <Button variant="secondary" onClick={addPending} disabled={!pending}>この条件セットを追加</Button>
              </div>
            </>} />
          {saveFailed && <div className="mt-3 px-4 text-xs text-danger-fg">保存できませんでした（条件を1つ以上入れ、タブは{MAX_CUSTOM_TABS}個までです）</div>}
        </div>
      </SubSheet>
      {/* 条件の編集は別のモーダル（検索画面と同じUI）。×・←・背景・戻るではこのモーダルだけを閉じる */}
      <SubSheet open={setIndex !== null} onClose={() => setSetIndex(null)} onBack={() => setSetIndex(null)} closeSelfOnly
        label="条件を編集" z="z-[70]"
        footer={<SheetFooter><Button onClick={commitSet}>決定</Button></SheetFooter>}>
        <TabConditionForm value={draft} onChange={setDraft} ownAddressOptions={ownOptions} />
      </SubSheet>
    </>
  );
}
