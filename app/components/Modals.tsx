import { useState } from "react";
import type { MailAppHook } from "../hooks/useMailApp";
import { ComposeNewChatModal } from "./modals/ComposeNewChatModal";
import { ReplyTargetModal } from "./modals/ReplyTargetModal";
import { CategorizedActionSelect } from "./modals/CategorizedActionSelect";
import { AccountMenuModal } from "./modals/AccountMenuModal";
import { SettingsModal } from "./modals/SettingsModal";
import { ConfirmUnpinModal, ConfirmDeleteModal, ConfirmDeleteGroupModal, ConfirmArchiveModal, ConfirmUnarchiveModal, ConfirmBlockModal } from "./modals/ConfirmModals";
import { RenameModal } from "./modals/RenameModal";
import { SelectSendAccountModal } from "./modals/SelectSendAccountModal";
import { LabelEditModal } from "./modals/LabelEditModal";
import { Sheet } from "./kit";
export { EmailModal } from "./modals/EmailModal";
export { AttachmentModal } from "./modals/AttachmentModal";
export { SearchModal } from "./modals/SearchModal";

export function Modals({ app }: { app: MailAppHook }) {
  // アカウントメニューで「ログアウト」を押したアカウント（確認を出している間だけ）
  const [logoutConfirm, setLogoutConfirm] = useState<string | null>(null);
  const { modal } = app.state;

  // 検索・設定は、それぞれ自分のシート（SearchModal・SettingsModal。中で画面が進み、見出しの ← と × を持つ）
  if (!modal || modal.type === "search") return null;
  if (modal.type === "settings") return <SettingsModal app={app} />;

  // 作成・転送・送信先の選択・ブロックの確認は、見出し（×）とフッター（キャンセル・主ボタン）を動かさず、中身だけスクロールする画面
  return (
    <Sheet page={modal.type === "compose_new_chat" || modal.type === "select_recipients" || modal.type === "confirm_block"}>

        {modal.type === "categorized_action_select" && (
          <CategorizedActionSelect app={app} modal={modal} />
        )}

        {(modal.type === "compose_new_chat" || modal.type === "select_recipients") && (
          <ComposeNewChatModal app={app} modal={modal} />
        )}

        {modal.type === "account_menu" && <AccountMenuModal app={app} logoutConfirm={logoutConfirm} setLogoutConfirm={setLogoutConfirm} />}


        {modal.type === "confirm_unpin" && <ConfirmUnpinModal app={app} modal={modal} />}

        {modal.type === "confirm_block" && <ConfirmBlockModal app={app} modal={modal} />}

        {modal.type === "confirm_delete" && <ConfirmDeleteModal app={app} modal={modal} />}

        {modal.type === "confirm_delete_group" && <ConfirmDeleteGroupModal app={app} modal={modal} />}

        {modal.type === "confirm_archive" && <ConfirmArchiveModal app={app} modal={modal} />}

        {modal.type === "confirm_unarchive" && <ConfirmUnarchiveModal app={app} modal={modal} />}

        {modal.type === "select_send_account" && <SelectSendAccountModal app={app} />}

        {modal.type === "select_reply_target" && <ReplyTargetModal app={app} />}

        {modal.type === "rename" && <RenameModal app={app} modal={modal} />}

        {modal.type === "label_edit" && <LabelEditModal app={app} modal={modal} />}

    </Sheet>
  );
}
