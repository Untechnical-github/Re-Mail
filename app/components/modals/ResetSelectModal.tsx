import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";
import { sameAccount } from "../../lib/accountTabs";

// 設定のリセット（チャットのピン留め・名前変更を元に戻す）の項目選び。設定のアカウントのタブから開き、そのアカウントのチャットだけが対象。メッセージのスター（Gmail のスター）は対象にしない
export function ResetSelectModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { selectedIds } = app.state;
  const { safeBack, exitAfterAction } = app.actions;
  const { pinnedChats, nameChangedChats } = app.computed;
  const account = modal.resetAccount || app.auth.session?.user?.email || "";
  const ofAccount = (room: string) => sameAccount(app.actions.roomAccountEmail(room), account);

  const pinChatItems: string[] = pinnedChats.filter(ofAccount);
  const nameChatItems: string[] = nameChangedChats.filter(ofAccount);

  const key = (category: string, level: string, id: string) => `${category}:${level}:${id}`;
  const totalCount = pinChatItems.length + nameChatItems.length;

  const renderChatRow = (category: string, c: string) => (
    <label key={key(category, "chat", c)} className="flex items-center gap-3 p-2 hover:bg-[#2B2D31] rounded cursor-pointer">
      <input type="checkbox" checked={selectedIds.includes(key(category, "chat", c))} onChange={() => app.actions.toggleSelection(key(category, "chat", c))} className="accent-[#5865F2]" />
      <span className="text-sm truncate">{app.actions.roomDisplayName(c)}</span>
    </label>
  );
  return (
    <div className="flex flex-col max-h-[80vh]">
      <div className="p-4 border-b border-[#1E1F22]">
        <h2 className="text-lg font-bold text-white">設定のリセット</h2>
        <p className="text-xs text-gray-400 mt-1">
          {account} のチャットのピン留めと名前変更が対象です（メッセージのスターは Gmail のスターなので、対象外です）
        </p>
      </div>
      <div className="p-2 overflow-y-auto flex-1 space-y-4">
        <div>
          <div className="text-xs font-bold text-gray-400 mb-1.5 px-2">ピン留め（チャットのみ）</div>
          {pinChatItems.map((c: string) => renderChatRow("pin", c))}
          {pinChatItems.length === 0 && <div className="text-gray-500 text-xs p-2 px-4">対象はありません</div>}
        </div>
        <div className="border-t border-[#1E1F22]/50 pt-2">
          <div className="text-xs font-bold text-gray-400 mb-1.5 px-2">名前変更（チャットのみ）</div>
          {nameChatItems.map((c: string) => renderChatRow("name", c))}
          {nameChatItems.length === 0 && <div className="text-gray-500 text-xs p-2 px-4">対象はありません</div>}
        </div>
        {totalCount === 0 && <div className="text-gray-500 text-sm p-4 text-center">リセットできる項目がありません</div>}
      </div>
      <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3">
        <button onClick={() => safeBack()} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
        <button
          disabled={selectedIds.length === 0}
          onClick={() => { app.actions.executeResetSelection(selectedIds); exitAfterAction(); }}
          className="px-4 py-2 bg-[#DA373C] text-white rounded text-sm font-bold hover:bg-[#a1282c] disabled:bg-[#3f4147] disabled:text-gray-500"
        >
          リセットする ({selectedIds.length})
        </button>
      </div>
    </div>
  );
}
