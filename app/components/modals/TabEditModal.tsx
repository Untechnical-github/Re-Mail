import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { customTabName, MAX_CUSTOM_TABS, HIDEABLE_TABS, HIDEABLE_TAB_LABELS, type CustomTab, type HideableTab } from "../../lib/customTabs";
import { EMPTY_ADVANCED, hasAdvanced, summarizeAdvanced, type AdvancedCriteria } from "../../lib/advancedConditions";
import { AdvancedConditionsEditor } from "./AdvancedConditionsEditor";

// 「タブを編集」（README §14.3）：条件に合うメールを含むチャットだけを出す、表示専用のタブを足す・直す・消す。
// 条件は検索と同じ詳細条件（AdvancedConditionsEditor。以前の Re:Mail 独自フィルターの条件）。Gmail のフィルターとは別もので、メールは動かさない。
// 2026-12-13 まではフィルターの条件画面（Gmail で表せる条件だけ）を使っていた。そのとき保存したタブもそのまま読める（customTabs.ts）
export function TabEditModal({ app }: { app: MailAppHook }) {
  // 開くたびに中身を作り直す（前に開いたときの編集途中の状態を残さない）
  if (app.state.modal?.type !== "tab_edit") return null;
  return <TabEditBody app={app} />;
}

function TabEditBody({ app }: { app: MailAppHook }) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [value, setValue] = useState<AdvancedCriteria>(EMPTY_ADVANCED);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const tabs: CustomTab[] = app.state.customTabs;
  const handleClose = () => app.actions.safeBack();
  // 受け取ったアドレスの選択肢：ログインしている全アカウントの自分のアドレス（タブはアカウントをまたぐ）
  const myEmail = app.auth?.session?.user?.email || "";
  const accounts = [myEmail, ...(app.state.linkedAccounts || [])].filter(Boolean);
  const ownOptions: string[] = [...new Set(accounts.flatMap(a => app.actions.ownAddressesFor(a) as string[]))];

  const openEdit = (tab: CustomTab | null) => {
    setValue(tab ? { conditionSets: tab.conditionSets.map(s => ({ ...s })), boxes: tab.boxes, ownAddresses: tab.ownAddresses } : EMPTY_ADVANCED);
    setEditingId(tab ? tab.id : "new");
    setSaveFailed(false);
  };
  const save = () => {
    const ok = editingId === "new" ? app.actions.addTab(value) : app.actions.editTab(editingId as string, value);
    if (ok) setEditingId(null); else setSaveFailed(true);
  };

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
      <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-lg flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
        <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
          {editingId !== null && <button onClick={() => setEditingId(null)} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>}
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-white">{editingId === null ? "タブを編集" : editingId === "new" ? "タブを追加" : "タブの条件"}</h2>
            {editingId === null && <p className="text-[11px] text-gray-500 mt-1">条件に合うメールを含むチャットだけを出す、表示専用のタブです（メールは動かしません）。名前は条件から自動で付きます</p>}
          </div>
        </div>

        {editingId === null ? (
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {/* スター付き・重要タブの表示／非表示（削除ではなく、いつでも戻せる。共通設定なのでほかの端末でも同じ） */}
            <div className="bg-[#232428] rounded p-2.5">
              <div className="text-xs font-bold text-gray-400 mb-1.5">標準のタブ</div>
              <div className="space-y-1">
                {HIDEABLE_TABS.map(t => {
                  const hidden = (app.state.hiddenTabs as HideableTab[]).includes(t);
                  return (
                    <label key={t} className="flex items-center justify-between gap-2 text-sm text-gray-200 cursor-pointer">
                      <span>{HIDEABLE_TAB_LABELS[t]}{hidden && <span className="text-[11px] text-gray-500 ml-2">（非表示）</span>}</span>
                      <span className="flex items-center gap-1.5 text-xs text-gray-400">
                        表示
                        <input type="checkbox" checked={!hidden} onChange={(e) => app.actions.setBuiltinTabHidden(t, !e.target.checked)} className="accent-[#5865F2]" />
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
            <button onClick={() => openEdit(null)} disabled={tabs.length >= MAX_CUSTOM_TABS}
              className="w-full text-left px-3 py-2.5 rounded bg-[#2B2D31] text-sm text-white hover:bg-[#35373C] transition font-bold disabled:opacity-40 disabled:pointer-events-none">
              ＋ 新しいタブを追加{tabs.length >= MAX_CUSTOM_TABS ? `（${MAX_CUSTOM_TABS}個まで）` : ""}
            </button>
            {tabs.length === 0 && <div className="text-xs text-gray-500 text-center py-6">追加したタブはありません</div>}
            {tabs.map(tab => (
              <div key={tab.id} className="flex items-center justify-between gap-2 bg-[#232428] rounded p-2.5">
                {deleteConfirm === tab.id ? (
                  <>
                    <span className="text-xs text-gray-300 flex-1">このタブを削除しますか？（メールは変わりません）</span>
                    <button onClick={() => { app.actions.deleteTab(tab.id); setDeleteConfirm(null); }} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">はい</button>
                    <button onClick={() => setDeleteConfirm(null)} className="text-xs font-bold text-gray-400 hover:text-white px-2 flex-shrink-0">いいえ</button>
                  </>
                ) : (
                  <>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-white truncate">{customTabName(tab)}</div>
                      <div className="text-[11px] text-gray-500 truncate">{summarizeAdvanced(tab)}</div>
                    </div>
                    <button onClick={() => openEdit(tab)} className="text-xs font-bold text-[#5865F2] hover:text-white px-2 flex-shrink-0">編集</button>
                    <button onClick={() => setDeleteConfirm(tab.id)} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">削除</button>
                  </>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div>
              <div className="text-xs font-bold text-gray-400 mb-1">タブの名前（条件から自動で付きます）</div>
              <div className="w-full bg-[#1E1F22] text-sm text-white px-3 py-2 rounded truncate">{hasAdvanced(value) ? customTabName(value) : "（条件を入れてください）"}</div>
            </div>
            <AdvancedConditionsEditor value={value} onChange={setValue} ownAddressOptions={ownOptions} />
            <div className="text-[11px] text-gray-500">場所は、一覧に出している場所（受信箱・送信済みなど）のメールの中で絞ります</div>
          </div>
        )}

        <div className="p-4 border-t border-[#1E1F22] flex justify-end items-center gap-3 flex-shrink-0">
          {editingId !== null && saveFailed && <span className="text-[11px] text-red-400">保存できませんでした（条件を1つ以上入れ、タブは{MAX_CUSTOM_TABS}個までです）</span>}
          <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">{editingId === null ? "閉じる" : "キャンセル"}</button>
          {editingId !== null && (
            <button onClick={save} disabled={!hasAdvanced(value)} className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] disabled:bg-[#3f4147] disabled:text-gray-500 transition">保存</button>
          )}
        </div>
      </div>
    </div>
  );
}
