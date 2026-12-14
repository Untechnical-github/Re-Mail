import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { customTabName, MAX_CUSTOM_TABS, type CustomTab } from "../../lib/customTabs";
import { EMPTY_ADVANCED, hasAdvanced, summarizeAdvanced, type AdvancedCriteria } from "../../lib/advancedConditions";
import { AdvancedConditionsEditor } from "./AdvancedConditionsEditor";

// 「タブを編集」（README §14.3。設定の「タブ」から開く。種類タブの表示・個人チャットに出すかは設定の画面）：条件に合うメールを含むチャットだけを出す、表示専用のタブを足す・直す・消す。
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
  // 設定の「タブ」から開く。閉じたら設定に戻る（アーカイブリストと同じく、履歴は積まない）
  const handleClose = () => app.actions.setModal({ type: "settings", targetMode: "all_chats", targets: [] });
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
    <div className="fixed inset-0 bg-scrim z-50 flex items-end justify-center sm:items-center sm:p-4 rm-fade-in" onClick={handleClose}>
      <div className="bg-app rounded-t-[20px] sm:rounded-card shadow-sheet sm:shadow-pop w-full sm:max-w-lg max-h-[92dvh] sm:max-h-[85dvh] flex flex-col border border-line rm-sheet-in pb-[env(safe-area-inset-bottom)] sm:pb-0" onClick={(e) => e.stopPropagation()}>
        <div className="p-4 border-b border-line flex items-center gap-3 flex-shrink-0">
          {editingId !== null && <button onClick={() => setEditingId(null)} className="text-muted hover:text-fg font-bold text-lg transition w-11 h-11 -ml-2 flex items-center justify-center flex-shrink-0" aria-label="戻る">←</button>}
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-fg">{editingId === null ? "タブを編集" : editingId === "new" ? "タブを追加" : "タブの条件"}</h2>
            {editingId === null && <p className="text-[11px] text-faint mt-1">条件に合うメールを含むチャットだけを出す、表示専用のタブです（メールは動かしません）。名前は条件から自動で付きます</p>}
          </div>
        </div>

        {editingId === null ? (
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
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
                    <button onClick={() => { app.actions.deleteTab(tab.id); setDeleteConfirm(null); }} className="text-xs font-bold text-danger-fg hover:text-danger-fg px-3 min-h-9 pointer-coarse:min-h-tap flex-shrink-0">はい</button>
                    <button onClick={() => setDeleteConfirm(null)} className="text-xs font-bold text-muted hover:text-fg px-3 min-h-9 pointer-coarse:min-h-tap flex-shrink-0">いいえ</button>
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
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div>
              <div className="text-xs font-bold text-muted mb-1">タブの名前（条件から自動で付きます）</div>
              <div className="w-full bg-sunken text-sm text-fg px-3 py-2 rounded truncate">{hasAdvanced(value) ? customTabName(value) : "（条件を入れてください）"}</div>
            </div>
            <AdvancedConditionsEditor value={value} onChange={setValue} ownAddressOptions={ownOptions} />
            <div className="text-[11px] text-faint">場所は、一覧に出している場所（受信箱・送信済みなど）のメールの中で絞ります</div>
          </div>
        )}

        <div className="p-4 border-t border-line flex justify-end items-center gap-3 flex-shrink-0">
          {editingId !== null && saveFailed && <span className="text-[11px] text-danger-fg">保存できませんでした（条件を1つ以上入れ、タブは{MAX_CUSTOM_TABS}個までです）</span>}
          <button onClick={handleClose} className="px-4 min-h-11 hover:underline text-fg-3 text-sm">{editingId === null ? "閉じる" : "キャンセル"}</button>
          {editingId !== null && (
            <button onClick={save} disabled={!hasAdvanced(value)} className="px-5 min-h-11 bg-primary text-white rounded-full text-sm font-bold hover:bg-primary-strong disabled:bg-active disabled:text-faint transition">保存</button>
          )}
        </div>
      </div>
    </div>
  );
}
