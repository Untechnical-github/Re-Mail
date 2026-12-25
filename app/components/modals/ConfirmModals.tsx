import { useState } from "react";
import { Button, SettingsGroup, SheetFooter, SheetPage, SubSheet, ToggleRow } from "../kit";
import { isActionBoxRestricted, getFindBarBoxKey } from "../../lib/filterMatch";
import { type RoomKeyStr } from "../../lib/roomKey";
import { inSelectedBoxes, moveConfirmText } from "../../lib/boxSummary";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import type { ModalState } from "../../types/mail";

// 確認のモーダルで、選んだチャット／メッセージのうち、表示中の場所（受信箱＋送信済み）と読み込んだメールを集める
// （useMailboxActions.ts の getActionableEmails と同じ決まり）
function getActionableEmails(app: MailAppHook, targets: string[], targetMode: string): Email[] {
  return app.actions.getActionableEmails(targets, targetMode);
}
// そのうち、場所ごとの選択画面で選んだ場所のメール（チャットのとき。lib/boxSummary.ts）
function actionableInBoxes(app: MailAppHook, modal: NonNullable<ModalState>): Email[] {
  return inSelectedBoxes(getActionableEmails(app, modal.targets, modal.targetMode), modal.boxes, app.auth?.session?.user?.email || "");
}

// 削除の確認（ほかのモーダルと共通。2026-12-16。× は常に出し、主ボタンは中央。設定・検索の中では ← でこの確認だけを閉じ、× で全体を閉じる。
// closeSelfOnly のときは × でもこの確認だけを閉じ、下の設定は残す＝フィルター削除。2026-12-17）
export function DeleteConfirmModal({ open, title = "削除の確認", message, onClose, onDelete, closeSelfOnly = false }: {
  open: boolean; title?: string; message: string; onClose: () => void; onDelete: () => void; closeSelfOnly?: boolean;
}) {
  return (
    <SubSheet open={open} onClose={onClose} label={title} z="z-[70]" closeSelfOnly={closeSelfOnly}
      footer={<SheetFooter><Button variant="danger" onClick={() => { onClose(); onDelete(); }}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 leading-relaxed">{message}</p>
    </SubSheet>
  );
}

// 削除の確認（「受信箱2件、アーカイブ3件のメールをゴミ箱に移動します。」だけを出す。0件の場所は出さない。2026-12-25 本人指示）
export function ConfirmDeleteModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { executeConfirmedAction, safeBack } = app.actions;
  // 対象はゴミ箱にないメール（送ったメールも 2026-12-14 から削除できる。場所の分け方は getFindBarBoxKey）。チャットは選択画面で選んだ場所だけ
  const liveEmails = actionableInBoxes(app, modal).filter(e => !isActionBoxRestricted("delete", getFindBarBoxKey(e)));
  return (
    <SheetPage title="削除の確認" onClose={safeBack}
      footer={<SheetFooter><Button variant="danger" disabled={liveEmails.length === 0} onClick={executeConfirmedAction}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">{moveConfirmText(liveEmails, "ゴミ箱")}</p>
    </SheetPage>
  );
}

// メールのアーカイブの確認（Gmail の「アーカイブ」と同じ。その1通だけを動かし、チャットは一覧に残る）
export function ConfirmArchiveModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { executeConfirmedAction, safeBack } = app.actions;
  if (modal.targetMode === "chat") return <ChatArchiveConfirm app={app} modal={modal} />;
  const archivable = actionableInBoxes(app, modal).filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e)));

  return (
    <SheetPage title="アーカイブ" onClose={safeBack}
      footer={<SheetFooter><Button disabled={archivable.length === 0} onClick={executeConfirmedAction}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">{moveConfirmText(archivable, "アーカイブ")}</p>
    </SheetPage>
  );
}

// チャットのアーカイブの確認（削除と同じく場所ごとの選択画面のあと。2026-12-25 本人指示）。
// 選べる場所をすべて選んだときだけ「新着メールもアーカイブする」を出し、今までの受信メールを（読み込んでいないものも）すべて Gmail でアーカイブする。
// オンなら、これから届くメールも Gmail のフィルターでアーカイブさせる（既定オン）。一部の場所だけなら、その場所の読み込み済みのメールだけ（executeConfirmedAction）。
// グループは「参加者のいずれかから」のフィルターになるので、その参加者から届いた別の話題のメール（1対1のメールも）もアーカイブされることを伝える
function ChatArchiveConfirm({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { safeBack, exitAfterAction, executeConfirmedAction, archiveChats } = app.actions;
  const rooms = modal.targets as RoomKeyStr[];
  const all = modal.allBoxes !== false;
  const hasGroup = rooms.some(r => !!app.state.chatConfigs[r]?.isGroup);
  const [future, setFuture] = useState(true);
  const archivable = actionableInBoxes(app, modal).filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e)));
  const run = () => { if (all) { exitAfterAction(); void archiveChats(rooms, future); } else void executeConfirmedAction(); };
  return (
    <SheetPage title="チャットをアーカイブ" onClose={safeBack}
      footer={<SheetFooter><Button disabled={!all && archivable.length === 0} onClick={run}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-3 leading-relaxed">{moveConfirmText(archivable, "アーカイブ")}</p>
      {all && (
        <SettingsGroup className="mb-3"
          footer={future
            ? `Gmail のフィルター（${hasGroup ? "相手・参加者のいずれか" : "その相手"}から届いたメールをアーカイブ）を作ります。チャットは一覧に出なくなります（検索から開けます。ピン留めしたチャットは出たままです）。設定のアーカイブ・フィルターの一覧から解除できます。`
            : "フィルターは作らないので、これから届くメールは受信箱に届きます。"}>
          <ToggleRow title="新着メールもアーカイブする" checked={future} onChange={setFuture} />
        </SettingsGroup>
      )}
      {all && hasGroup && future && (
        <p className="text-xs text-pin mb-0 leading-relaxed">
          グループのフィルターは「参加者のいずれかから届いたメール」をアーカイブします。参加者から届いた、このグループとは別の話題のメール（その人との1対1のメールなど）もアーカイブされます。
        </p>
      )}
    </SheetPage>
  );
}

// アーカイブの解除の確認：チャットは継続ルールを消し、アーカイブ済みのメールをすべて受信箱に戻す。
// メール（アーカイブタブのアクションバー。2026-12-17）は、選んだアーカイブ済みのメールだけを受信箱・送信済みへ戻す
export function ConfirmUnarchiveModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { safeBack, exitAfterAction, executeConfirmedAction, unarchiveChats, roomDisplayName } = app.actions;
  if (modal.targetMode === "msg") {
    const count = getActionableEmails(app, modal.targets, modal.targetMode)
      .filter(e => getFindBarBoxKey(e) === "archive").length;
    return (
      <SheetPage title="アーカイブを解除" onClose={safeBack}
        footer={<SheetFooter><Button disabled={count === 0} onClick={executeConfirmedAction}>解除する</Button></SheetFooter>}>
        <p className="text-sm text-fg-3 mb-0 leading-relaxed">
          選択したメールを Gmail の受信箱・送信済みへ戻します（受け取ったメールは受信箱、送ったメールは送信済み）。チャットのアーカイブ（Gmail のフィルター）は解除しません。<br/>
          <span className="text-primary font-bold">（対象のメール: {count}件）</span>
        </p>
      </SheetPage>
    );
  }
  const rooms = modal.targets as RoomKeyStr[];
  return (
    <SheetPage title="アーカイブを解除" onClose={safeBack}
      footer={<SheetFooter><Button onClick={() => { exitAfterAction(); void unarchiveChats(rooms); }}>解除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">
        {rooms.length === 1 ? `「${roomDisplayName(rooms[0])}」` : `選択した${rooms.length}件のチャット`}の自動のアーカイブをやめ、アーカイブ済みのメールをすべて Gmail の受信箱に戻します（チャットのアーカイブの前に1通ずつアーカイブしていたメールも戻ります。迷惑メール・ゴミ箱のメールは動かしません）。
      </p>
    </SheetPage>
  );
}
