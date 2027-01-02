import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { customTabName, CUSTOM_TAB_NAME_MAX_CHARS, type CustomTab } from "../../lib/customTabs";
import { MAX_ADVANCED_SETS, cleanConditionSet, hasAdvanced, summarizeAdvancedSet, type AdvancedCriteria, type AdvancedSet } from "../../lib/advancedConditions";
import { TabConditionForm } from "./AdvancedConditionsEditor";
import { AddPillButton, Button, ConditionList, InputField, SheetFooter, SubSheet } from "../kit";

// タブの追加・編集（README §14.3。設定の「タブ」の下段（種類）のタブ一覧から、新たにモーダルを出して開く。2026-12-18 本人指示。
// 以前は設定の中の画面で、一覧画面もあった。追加したタブは下段のタブ一覧にほかのタブと同じように並び、右側の編集・削除ボタンから扱う）：
// 条件に合うメールを含むチャットだけを出す、表示専用のタブを足す・直す。条件は検索画面と同じUI（AdvancedConditionsEditor の TabConditionForm）。
// Gmail のフィルターとは別もので、メールは動かさない。
// タブの名前はほかの画面と同じ見出し付きの入力欄（kit の InputField。2026-12-22 本人指示）。
// 条件（OR）はこのモーダルの中で条件ごとに開閉する（2027-01-02 本人指示。フィルターの条件と同じ kit の ConditionList・AddPillButton）。
// 同時に開くのは1つだけで、＋は開いている条件を閉じて新しい条件を開く。閉じても入力は保持し、保存では入力中の条件も含める（空の条件は含めない）。
// タブのモーダルの×・背景・端末の戻るでこのモーダルだけを閉じる（下の設定は残る。フィルターの追加・編集と同じ closeSelfOnly）。
// 編集中の値はこの部品が持つ（閉じたら捨てる）
export function TabEditModal({ app, tab, onClose }: { app: MailAppHook; tab: CustomTab | null; onClose: () => void }) {
  // 入力中の条件（空の語などを含む。保存では落とす）と、開いている条件（null は全部閉じている）。新しいタブは空の条件1つを開いて始める
  const [sets, setSets] = useState<AdvancedSet[]>(() => tab ? tab.conditionSets.map(s => ({ ...s })) : [{}]);
  const [open, setOpen] = useState<number | null>(tab ? null : 0);
  // 手で付けた名前（空なら条件から自動で付ける。2026-12-18）
  const [name, setName] = useState(tab?.name || "");
  const cleaned = sets.map(s => cleanConditionSet(s));
  const value: AdvancedCriteria = { conditionSets: cleaned.filter((s): s is AdvancedSet => !!s).slice(0, MAX_ADVANCED_SETS) };
  // ＋は上限まで、空の条件が無いときだけ押せる
  const canAdd = sets.length < MAX_ADVANCED_SETS && cleaned.every(Boolean);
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
  const add = () => {
    if (!canAdd) return;
    setSets([...sets, {}]);
    setOpen(sets.length);
  };
  const remove = (i: number) => {
    setSets(sets.filter((_, j) => j !== i));
    setOpen(open === null || open === i ? null : open > i ? open - 1 : open);
    setSaveFailed(false);
  };

  return (
    <>
      <SubSheet open onClose={onClose} closeSelfOnly label={tab === null ? "タブを追加" : "タブを編集"} z="z-[65]"
        footer={
          <SheetFooter>
            <Button onClick={save} disabled={!hasAdvanced(value)}>保存</Button>
          </SheetFooter>
        }>
        <div>
          <InputField label="タブの名前" value={name} maxLength={CUSTOM_TAB_NAME_MAX_CHARS} onChange={setName}
            placeholder={hasAdvanced(value) ? customTabName(value) : undefined} />
          <div className="mt-6 space-y-2">
            <ConditionList titles={cleaned.map(s => (s ? summarizeAdvancedSet(s) : "") || "条件")} open={open} onOpen={setOpen} onDelete={remove}
              render={(i) => <TabConditionForm value={sets[i]} onChange={(v) => { setSets(prev => prev.map((s, j) => (j === i ? v : s))); setSaveFailed(false); }} ownAddressOptions={ownOptions} />} />
            <AddPillButton label="条件を追加" onClick={add} disabled={!canAdd} />
          </div>
          {saveFailed && <div className="mt-3 px-4 text-xs text-danger-fg">タブの保存に失敗しました</div>}
        </div>
      </SubSheet>
    </>
  );
}
