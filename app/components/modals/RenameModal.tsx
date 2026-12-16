import { Button, SheetFooter, SheetPage } from "../kit";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";

// チャットの名前の変更
export function RenameModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { renameInput } = app.state;
  const { setRenameInput, renameChat, safeBack } = app.actions;
  const apply = () => {
    renameChat(modal.targets[0] as RoomKeyStr, renameInput);
    safeBack();
  };
  return (
    <SheetPage title="名前の変更" onClose={safeBack}
      footer={<SheetFooter><Button onClick={apply}>変更する</Button></SheetFooter>}>
      <input
        type="text"
        value={renameInput}
        onChange={(e) => setRenameInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") apply(); }}
        className="w-full bg-sunken text-fg px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-primary"
        autoFocus
        placeholder="カスタム名を入力..."
      />
    </SheetPage>
  );
}
