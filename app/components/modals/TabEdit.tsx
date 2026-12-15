import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { TabEditStep } from "../../types/mail";
import { customTabName, MAX_CUSTOM_TABS, type CustomTab } from "../../lib/customTabs";
import { EMPTY_ADVANCED, MAX_ADVANCED_SETS, cleanConditionSet, hasAdvanced, summarizeAdvanced, summarizeAdvancedSet, type AdvancedCriteria, type AdvancedSet } from "../../lib/advancedConditions";
import { ConditionSetForm, ConditionSetList, DetailConditions, TextRulesEditor } from "./AdvancedConditionsEditor";
import { Button, SheetFooter, SheetPage } from "../kit";

// 「タブを追加・編集」（README §14.3。設定の「タブ」から入る、設定の中の画面。種類タブの表示・個人チャットに出すかは「タブ」の画面）：
// 条件に合うメールを含むチャットだけを出す、表示専用のタブを足す・直す・消す。条件は検索と同じ詳細条件（AdvancedConditionsEditor）。Gmail のフィルターとは別もので、メールは動かさない。
// 画面は「一覧（list）→ タブの条件（edit。条件セットの OR の一覧）→ 条件セット（set。場所・受け取ったアドレスもセットごと）」と進み、← とブラウザの戻るで1つずつ戻る。
// 編集中の値はこの部品が持つ（一覧まで戻ったら捨てる。× は設定ごと閉じて捨てる）
export function TabEdit({ app, step, push, back }: { app: MailAppHook; step: TabEditStep; push: (step: TabEditStep) => void; back: () => void }) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [value, setValue] = useState<AdvancedCriteria>(EMPTY_ADVANCED);
  // 条件セットの画面で編集しているセット（"new" は追加）と、その入力中の値
  const [setIndex, setSetIndex] = useState<number | "new">("new");
  const [draft, setDraft] = useState<AdvancedSet>({});
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const tabs: CustomTab[] = app.state.customTabs;
  // 受け取ったアドレスの選択肢：ログインしている全アカウントの自分のアドレス（タブはアカウントをまたぐ）
  const myEmail = app.auth?.session?.user?.email || "";
  const accounts = [myEmail, ...(app.state.linkedAccounts || [])].filter(Boolean);
  const ownOptions: string[] = [...new Set(accounts.flatMap(a => app.actions.ownAddressesFor(a) as string[]))];

  const openEdit = (tab: CustomTab | null) => {
    setValue(tab ? { conditionSets: tab.conditionSets.map(s => ({ ...s })) } : EMPTY_ADVANCED);
    setEditingId(tab ? tab.id : "new");
    setSaveFailed(false);
    push("edit");
  };
  const save = () => {
    const ok = editingId === "new" ? app.actions.addTab(value) : app.actions.editTab(editingId as string, value);
    if (ok) back(); else setSaveFailed(true);
  };
  const openSet = (i: number | "new") => {
    setDraft(i === "new" ? {} : { ...value.conditionSets[i] });
    setSetIndex(i);
    push("set");
  };
  // 決定：入力中の空の語などを落として一覧に入れる（何も無くなったセットは消す）
  const commitSet = () => {
    const s = cleanConditionSet(draft);
    const sets = [...value.conditionSets];
    if (setIndex === "new") { if (s) sets.push(s); }
    else if (s) sets[setIndex] = s; else sets.splice(setIndex, 1);
    setValue({ conditionSets: sets });
    setSaveFailed(false);
    back();
  };

  if (step === "set") {
    // 検索の条件画面と同じ並び：キーワード・対象・含む／含まない（テキスト条件。タブは複数）、その下に「詳細条件」（場所・受け取ったアドレス・方向など）
    const { textRules, ...detail } = draft;
    const detailOn = Object.keys(detail).length > 0;
    return (
      <SheetPage title={setIndex === "new" ? "条件セットを追加" : "条件セットを編集"} onBack={back} bodyClassName="pb-4"
        footer={<SheetFooter onCancel={back}><Button onClick={commitSet}>決定</Button></SheetFooter>}>
        <div className="px-3 pb-2 border-b border-line">
          <TextRulesEditor rules={textRules || []} onChange={(r) => setDraft(r.length > 0 ? { ...draft, textRules: r } : detail)} title="キーワード" addLabel="＋キーワードを追加" />
        </div>
        <DetailConditions on={detailOn} summary={summarizeAdvancedSet(detail)} onClear={() => setDraft(textRules ? { textRules } : {})}>
          <ConditionSetForm value={draft} onChange={setDraft} showText={false} ownAddressOptions={ownOptions} />
          <div className="text-[11px] text-faint">中の条件はすべて満たすものが対象です。場所は、一覧に出している場所（受信箱・送信済みなど）のメールの中で絞ります</div>
        </DetailConditions>
      </SheetPage>
    );
  }

  if (step === "edit") {
    return (
      <SheetPage title={editingId === "new" ? "タブを追加" : "タブの条件"} onBack={back}
        footer={
          <SheetFooter onCancel={back}>
            <Button onClick={save} disabled={!hasAdvanced(value)}>保存</Button>
          </SheetFooter>
        }>
        <div className="space-y-4">
          <div>
            <div className="text-xs font-bold text-muted mb-1">タブの名前（条件から自動で付きます）</div>
            <div className="w-full bg-sunken text-sm text-fg px-3 py-2 rounded truncate">{hasAdvanced(value) ? customTabName(value) : "（条件を入れてください）"}</div>
          </div>
          <ConditionSetList sets={value.conditionSets} max={MAX_ADVANCED_SETS} onEdit={openSet} onAdd={() => openSet("new")}
            onDelete={(i) => setValue({ conditionSets: value.conditionSets.filter((_, j) => j !== i) })} />
          {saveFailed && <div className="text-[11px] text-danger-fg">保存できませんでした（条件を1つ以上入れ、タブは{MAX_CUSTOM_TABS}個までです）</div>}
        </div>
      </SheetPage>
    );
  }

  return (
    <SheetPage title="タブを追加・編集" onBack={back}>
      <p className="text-[11px] text-faint mb-3">条件に合うメールを含むチャットだけを出す、表示専用のタブです（メールは動かしません）。名前は条件から自動で付きます</p>
      <div className="space-y-2">
        <button onClick={() => openEdit(null)} disabled={tabs.length >= MAX_CUSTOM_TABS}
          className="w-full text-left px-3 min-h-tap rounded-xl bg-surface text-sm text-fg hover:bg-hover transition font-bold disabled:opacity-40 disabled:pointer-events-none">
          ＋ 新しいタブを追加{tabs.length >= MAX_CUSTOM_TABS ? `（${MAX_CUSTOM_TABS}個まで）` : ""}
        </button>
        {tabs.length === 0 && <div className="text-xs text-faint text-center py-6">追加したタブはありません</div>}
        {tabs.map(tab => (
          <div key={tab.id} className="flex items-center justify-between gap-2 bg-surface-2 rounded p-2.5">
            {deleteConfirm === tab.id ? (
              <>
                <span className="text-xs text-fg-3 flex-1">このタブを削除しますか？（メールは変わりません）</span>
                <button onClick={() => setDeleteConfirm(null)} className="text-xs font-bold text-muted hover:text-fg px-3 min-h-9 pointer-coarse:min-h-tap flex-shrink-0">いいえ</button>
                <button onClick={() => { app.actions.deleteTab(tab.id); setDeleteConfirm(null); }} className="text-xs font-bold text-danger-fg hover:text-danger-fg px-3 min-h-9 pointer-coarse:min-h-tap flex-shrink-0">はい</button>
              </>
            ) : (
              <>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-fg truncate">{customTabName(tab)}</div>
                  <div className="text-[11px] text-faint truncate">{summarizeAdvanced(tab)}</div>
                </div>
                <button onClick={() => openEdit(tab)} className="text-xs font-bold text-primary hover:text-fg px-3 min-h-9 pointer-coarse:min-h-tap flex-shrink-0">編集</button>
                <button onClick={() => setDeleteConfirm(tab.id)} className="text-xs font-bold text-danger-fg hover:text-danger-fg px-3 min-h-9 pointer-coarse:min-h-tap flex-shrink-0">削除</button>
              </>
            )}
          </div>
        ))}
      </div>
    </SheetPage>
  );
}
