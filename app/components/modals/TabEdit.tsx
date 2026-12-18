import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { customTabName, CUSTOM_TAB_NAME_MAX_CHARS, MAX_CUSTOM_TABS, type CustomTab } from "../../lib/customTabs";
import { EMPTY_ADVANCED, MAX_ADVANCED_SETS, cleanConditionSet, hasAdvanced, type AdvancedCriteria, type AdvancedSet } from "../../lib/advancedConditions";
import { ConditionSetList, TabConditionForm } from "./AdvancedConditionsEditor";
import { Button, SheetFooter, SubSheet } from "../kit";

// タブの追加・編集（README §14.3。設定の「タブ」の種類のタブ一覧から、新たにモーダルを出して開く。2026-12-18 本人指示。
// 以前は設定の中の画面で、一覧画面もあった。追加したタブは種類のタブ一覧にほかのタブと同じように並び、右側の編集・削除ボタンから扱う）：
// 条件に合うメールを含むチャットだけを出す、表示専用のタブを足す・直す。条件は検索画面と同じUI（AdvancedConditionsEditor の TabConditionForm）。
// Gmail のフィルターとは別もので、メールは動かさない。
// 条件セットの追加・編集は、このモーダルの上に別のモーダルを出して行う（2026-12-18 本人指示）。
// 条件モーダルの×・←・背景・端末の戻るでは条件モーダルだけを閉じ（入力は捨てる）、下のタブのモーダルは残る。
// タブのモーダルの×・背景・端末の戻るでこのモーダルだけを閉じる（下の設定は残る。フィルターの追加・編集と同じ closeSelfOnly）。
// 編集中の値はこの部品が持つ（閉じたら捨てる）
export function TabEditModal({ app, tab, onClose }: { app: MailAppHook; tab: CustomTab | null; onClose: () => void }) {
  const [value, setValue] = useState<AdvancedCriteria>(() => tab ? { conditionSets: tab.conditionSets.map(s => ({ ...s })) } : EMPTY_ADVANCED);
  // 手で付けた名前（空なら条件から自動で付ける。2026-12-18）
  const [name, setName] = useState(tab?.name || "");
  // 条件モーダルで編集しているセット（"new" は追加、null は閉じている）と、その入力中の値
  const [setIndex, setSetIndex] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<AdvancedSet>({});
  const [saveFailed, setSaveFailed] = useState(false);
  // 受け取ったアドレスの選択肢：ログインしている全アカウントの自分のアドレス（タブはアカウントをまたぐ）
  const myEmail = app.auth?.session?.user?.email || "";
  const accounts = [myEmail, ...(app.state.linkedAccounts || [])].filter(Boolean);
  const ownOptions: string[] = [...new Set(accounts.flatMap(a => app.actions.ownAddressesFor(a) as string[]))];

  const save = () => {
    const conditions = { ...value, name: name.trim() || undefined };
    const ok = tab === null ? app.actions.addTab(conditions) : app.actions.editTab(tab.id, conditions);
    if (ok) onClose(); else setSaveFailed(true);
  };
  const openSet = (i: number | "new") => {
    setDraft(i === "new" ? {} : { ...value.conditionSets[i] });
    setSetIndex(i);
  };
  // 決定：入力中の空の語などを落として一覧に入れる（何も無くなったセットは消す）
  const commitSet = () => {
    const s = cleanConditionSet(draft);
    const sets = [...value.conditionSets];
    if (setIndex === "new") { if (s) sets.push(s); }
    else if (typeof setIndex === "number") { if (s) sets[setIndex] = s; else sets.splice(setIndex, 1); }
    setValue({ conditionSets: sets });
    setSaveFailed(false);
    setSetIndex(null);
  };

  return (
    <>
      <SubSheet open onClose={onClose} closeSelfOnly label={tab === null ? "タブを追加" : "タブを編集"} z="z-[65]"
        footer={
          <SheetFooter>
            <Button onClick={save} disabled={!hasAdvanced(value)}>保存</Button>
          </SheetFooter>
        }>
        <div className="space-y-4">
          <div>
            <div className="text-xs font-bold text-muted mb-1">タブの名前</div>
            <input value={name} maxLength={CUSTOM_TAB_NAME_MAX_CHARS} onChange={e => setName(e.target.value)}
              placeholder={hasAdvanced(value) ? customTabName(value) : "（条件を入れてください）"} aria-label="タブの名前"
              className="w-full min-w-0 min-h-tap bg-sunken text-sm text-fg px-4 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary" />
          </div>
          <ConditionSetList sets={value.conditionSets} max={MAX_ADVANCED_SETS} onEdit={openSet} onAdd={() => openSet("new")}
            onDelete={(i) => setValue({ conditionSets: value.conditionSets.filter((_, j) => j !== i) })} />
          {saveFailed && <div className="text-[11px] text-danger-fg">保存できませんでした（条件を1つ以上入れ、タブは{MAX_CUSTOM_TABS}個までです）</div>}
        </div>
      </SubSheet>
      {/* 条件の追加・編集は別のモーダル（検索画面と同じUI）。×・←・背景・戻るではこのモーダルだけを閉じる */}
      <SubSheet open={setIndex !== null} onClose={() => setSetIndex(null)} onBack={() => setSetIndex(null)} closeSelfOnly
        label={setIndex === "new" ? "条件を追加" : "条件を編集"} z="z-[70]"
        footer={<SheetFooter><Button onClick={commitSet}>決定</Button></SheetFooter>}>
        <TabConditionForm value={draft} onChange={setDraft} ownAddressOptions={ownOptions} />
      </SubSheet>
    </>
  );
}
