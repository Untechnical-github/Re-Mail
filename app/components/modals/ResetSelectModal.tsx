import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";
import { sameAccount } from "../../lib/accountTabs";
import { Button, Checkbox } from "../kit";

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
    <Checkbox key={key(category, "chat", c)} className="w-full px-3 rounded-xl hover:bg-hover" label={<span className="truncate block">{app.actions.roomDisplayName(c)}</span>}
      checked={selectedIds.includes(key(category, "chat", c))} onChange={() => app.actions.toggleSelection(key(category, "chat", c))} />
  );
  return (
    <div className="flex flex-col max-h-[80vh]">
      <div className="p-4 border-b border-line">
        <h2 className="text-lg font-bold text-fg">設定のリセット</h2>
        <p className="text-xs text-muted mt-1">
          {account} のチャットのピン留めと名前変更が対象です（メッセージのスターは Gmail のスターなので、対象外です）
        </p>
      </div>
      <div className="p-2 overflow-y-auto flex-1 space-y-4">
        <div>
          <div className="text-xs font-bold text-muted mb-1.5 px-2">ピン留め（チャットのみ）</div>
          {pinChatItems.map((c: string) => renderChatRow("pin", c))}
          {pinChatItems.length === 0 && <div className="text-faint text-xs p-2 px-4">対象はありません</div>}
        </div>
        <div className="border-t border-line pt-2">
          <div className="text-xs font-bold text-muted mb-1.5 px-2">名前変更（チャットのみ）</div>
          {nameChatItems.map((c: string) => renderChatRow("name", c))}
          {nameChatItems.length === 0 && <div className="text-faint text-xs p-2 px-4">対象はありません</div>}
        </div>
        {totalCount === 0 && <div className="text-faint text-sm p-4 text-center">リセットできる項目がありません</div>}
      </div>
      <div className="p-4 border-t border-line flex justify-end gap-3">
        <Button variant="ghost" onClick={() => safeBack()}>キャンセル</Button>
        <Button variant="danger" disabled={selectedIds.length === 0} onClick={() => { app.actions.executeResetSelection(selectedIds); exitAfterAction(); }}>
          リセットする ({selectedIds.length})
        </Button>
      </div>
    </div>
  );
}
