import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { sameAccount } from "../../lib/accountTabs";
import { Button, Checkbox, SheetFooter, SheetPage } from "../kit";

// 設定のリセット（チャットのピン留め・名前変更を元に戻す）の項目選び（README §14.6。設定のアカウントの画面から入る、設定の中の1画面）。
// そのアカウントのチャットだけが対象。メッセージのスター（Gmail のスター）は対象にしない。リセットしたら、キャンセル・← と同じくアカウントの画面に戻る
export function ResetSelect({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
  const { pinnedChats, nameChangedChats } = app.computed;
  // 選んだ項目（"pin:chat:<room>" / "name:chat:<room>"。executeResetSelection の形）。この画面の中だけで持つ
  const [selected, setSelected] = useState<string[]>([]);
  const ofAccount = (room: string) => sameAccount(app.actions.roomAccountEmail(room), account);

  const pinChatItems: string[] = pinnedChats.filter(ofAccount);
  const nameChatItems: string[] = nameChangedChats.filter(ofAccount);

  const key = (category: string, level: string, id: string) => `${category}:${level}:${id}`;
  const totalCount = pinChatItems.length + nameChatItems.length;
  const toggle = (k: string) => setSelected(prev => (prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k]));

  const renderChatRow = (category: string, c: string) => (
    <Checkbox key={key(category, "chat", c)} className="w-full px-3 rounded-xl hover:bg-hover" label={<span className="truncate block">{app.actions.roomDisplayName(c)}</span>}
      checked={selected.includes(key(category, "chat", c))} onChange={() => toggle(key(category, "chat", c))} />
  );
  return (
    <SheetPage title="設定のリセット" onBack={onBack} footer={
      <SheetFooter onCancel={onBack}>
        <Button variant="danger" disabled={selected.length === 0} onClick={() => { app.actions.executeResetSelection(selected); onBack(); }}>
          リセットする ({selected.length})
        </Button>
      </SheetFooter>
    }>
      <p className="text-xs text-muted mb-3">
        {account} のチャットのピン留めと名前変更が対象です（メッセージのスターは Gmail のスターなので、対象外です）
      </p>
      <div className="space-y-4">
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
    </SheetPage>
  );
}
