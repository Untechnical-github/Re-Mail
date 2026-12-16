import { useState } from "react";
import { Button, SheetFooter, SheetPage, SubSheet } from "../kit";
import { BlockOptions, DEFAULT_BLOCK_CHOICE, type BlockChoice } from "./shared";
import { isActionBoxRestricted, getFindBarBoxKey } from "../../lib/filterMatch";
import { type RoomKeyStr } from "../../lib/roomKey";
import { blockableAddress } from "../../lib/chatBlock";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import type { ModalState } from "../../types/mail";

// 確認のモーダルで、選んだチャット／メッセージのうち、表示中の場所（受信箱＋送信済み）と読み込んだメールを集める
// （useMailboxActions.ts の getActionableEmails と同じ決まり）
function getActionableEmails(app: MailAppHook, targets: string[], targetMode: string): Email[] {
  return app.actions.getActionableEmails(targets, targetMode);
}

// 削除の確認（ほかのモーダルと共通。2026-12-16。× は常に出し、主ボタンは中央。設定・検索の中では ← でこの確認だけを閉じ、× で全体を閉じる）
export function DeleteConfirmModal({ open, title = "削除の確認", message, onClose, onDelete }: {
  open: boolean; title?: string; message: string; onClose: () => void; onDelete: () => void;
}) {
  return (
    <SubSheet open={open} onClose={onClose} label={title} z="z-[70]"
      footer={<SheetFooter><Button variant="danger" onClick={() => { onClose(); onDelete(); }}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 leading-relaxed">{message}</p>
    </SubSheet>
  );
}

// チャットのピン留めの解除の確認（メッセージのスターを外すときは確認を出さない。純正 Gmail と同じ）
export function ConfirmUnpinModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { executeConfirmedAction, safeBack } = app.actions;
  return (
    <SheetPage title="ピン留めを解除" onClose={safeBack}
      footer={<SheetFooter><Button onClick={executeConfirmedAction}>解除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">
        選択した {modal.targets.length} 件のチャットのピン留めを解除しますか？
      </p>
    </SheetPage>
  );
}

// 削除の確認
export function ConfirmDeleteModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { executeConfirmedAction, safeBack } = app.actions;
  const targetEmails = getActionableEmails(app, modal.targets, modal.targetMode);
  
  // 対象はゴミ箱にないメール（送ったメールも 2026-12-14 から削除できる。場所の分け方は getFindBarBoxKey）
  const liveEmails = targetEmails.filter(e => !isActionBoxRestricted("delete", getFindBarBoxKey(e)));
  const countOf = (box: string) => liveEmails.filter(e => getFindBarBoxKey(e) === box).length;
  const inboxCount = countOf("inbox");
  const sentCount = countOf("sent");
  const spamCount = countOf("spam");
  const archiveCount = countOf("archive");
  
  const toTrashCount = liveEmails.length;
  
  return (
    <SheetPage title="削除の確認" onClose={safeBack}
      footer={<SheetFooter><Button variant="danger" disabled={toTrashCount === 0} onClick={executeConfirmedAction}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-4 leading-relaxed">
        選択したアイテムを削除します。(対象: 合計 {liveEmails.length} 件)
      </p>
      <div className="bg-surface p-3 rounded border border-line mb-0 space-y-2 text-[13px] text-fg-3">
        <div className="font-bold text-muted border-b border-line pb-1 mb-2 text-xs">【処理の内訳】</div>
        {toTrashCount > 0 ? (
          <div>
            ・受信箱: {inboxCount}件 / 送信済み: {sentCount}件 / アーカイブ: {archiveCount}件 / 迷惑: {spamCount}件 <br/>
            <span className="text-pin ml-3">→ ゴミ箱へ移動します。</span>
          </div>
        ) : (
          <div className="text-faint">削除可能なアイテムがありません。</div>
        )}
      </div>
    </SheetPage>
  );
}

// グループチャットの削除の確認
export function ConfirmDeleteGroupModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { safeBack, exitAfterAction } = app.actions;
  return (
    <SheetPage title="グループチャットの削除" onClose={safeBack}
      footer={<SheetFooter><Button variant="danger" onClick={() => { modal.targets.forEach((room: string) => app.actions.deleteChatConfigByRoomKey(room as RoomKeyStr)); exitAfterAction(); }}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">
        選択した{modal.targets.length}件のグループチャットのみを削除します。<br/>
        <span className="text-primary font-bold">グループに含まれる個別のチャットや、実際のメール自体は削除されません。</span>
      </p>
    </SheetPage>
  );
}

// メールのアーカイブの確認（Gmail の「アーカイブ」と同じ。その1通だけを動かし、チャットは一覧に残る）
export function ConfirmArchiveModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { executeConfirmedAction, safeBack } = app.actions;
  if (modal.targetMode === "chat") return <ChatArchiveConfirm app={app} modal={modal} />;
  const targetEmails = getActionableEmails(app, modal.targets, modal.targetMode);
  const archivableCount = targetEmails.filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e))).length;

  return (
    <SheetPage title="アーカイブ" onClose={safeBack}
      footer={<SheetFooter><Button onClick={executeConfirmedAction}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">
        選択したメールを Gmail でアーカイブします（受信箱から外れます。純正 Gmail の「アーカイブ」と同じです）。<br/>
        <span className="text-primary font-bold">（対象のメール: {archivableCount}件）</span>
      </p>
    </SheetPage>
  );
}

// チャットのアーカイブの確認：今までの受信メールをすべて Gmail でアーカイブし、これから届くメールは Gmail のフィルターでアーカイブさせる。
// グループは「参加者のいずれかから」のフィルターになるので、その参加者から届いた別の話題のメール（1対1のメールも）もアーカイブされることを伝える
function ChatArchiveConfirm({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { safeBack, exitAfterAction, archiveChats, roomDisplayName } = app.actions;
  const rooms = modal.targets as RoomKeyStr[];
  const hasGroup = rooms.some(r => !!app.state.chatConfigs[r]?.isGroup);
  return (
    <SheetPage title="チャットをアーカイブ" onClose={safeBack}
      footer={<SheetFooter><Button onClick={() => { exitAfterAction(); void archiveChats(rooms); }}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-3 leading-relaxed">
        {rooms.length === 1 ? `「${roomDisplayName(rooms[0])}」` : `選択した${rooms.length}件のチャット`}の受信箱のメールを、読み込んでいないものも含めてすべて Gmail でアーカイブします。これから届くメールも自動でアーカイブします。
      </p>
      <ul className="text-xs text-muted mb-3 space-y-1 list-disc pl-5">
        <li>チャットは一覧に出なくなります（検索から開けます。ピン留めしたチャットは出たままです）</li>
        <li>迷惑メール・ゴミ箱のメールは動かしません</li>
        <li>これから届くメールは、Gmail のフィルター（{hasGroup ? "相手・参加者のいずれか" : "その相手"}から届いたメールをアーカイブ）で Gmail がアーカイブします。Re:Mail を開いていなくても効きます</li>
        <li>解除すると、そのフィルターを消して、アーカイブ済みのメールをすべて受信箱に戻します（設定のアーカイブ・フィルターの一覧から解除できます）</li>
      </ul>
      {hasGroup && (
        <p className="text-xs text-pin mb-0 leading-relaxed">
          グループのフィルターは「参加者のいずれかから届いたメール」をアーカイブします。参加者から届いた、このグループとは別の話題のメール（その人との1対1のメールなど）もアーカイブされます。
        </p>
      )}
    </SheetPage>
  );
}

// チャットのアーカイブの解除の確認：継続ルールを消し、アーカイブ済みのメールをすべて受信箱に戻す
export function ConfirmUnarchiveModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { safeBack, exitAfterAction, unarchiveChats, roomDisplayName } = app.actions;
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

// チャットのブロックの確認（設定のブロックと同じ Gmail のフィルター。これまでのメールも対象にするかを選ぶ。行き先はゴミ箱だけ）
export function ConfirmBlockModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { safeBack, exitAfterAction, blockChats, roomDisplayName, getRoomAddress } = app.actions;
  const rooms = modal.targets as RoomKeyStr[];
  const isGroup = (r: RoomKeyStr) => !!app.state.chatConfigs[r]?.isGroup;
  const blockable = rooms.filter(r => blockableAddress(r, isGroup(r), getRoomAddress(r)) !== null);
  const [choice, setChoice] = useState<BlockChoice>(DEFAULT_BLOCK_CHOICE);
  return (
    <SheetPage title="チャットをブロック" onClose={safeBack}
      footer={<SheetFooter><Button variant="danger" disabled={blockable.length === 0} onClick={() => { void blockChats(blockable, choice); exitAfterAction(); }}>ブロックする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-3 leading-relaxed">
        {blockable.length === 1 ? `「${roomDisplayName(blockable[0])}」` : `選択した${blockable.length}件のチャット`}の相手からこれから届くメールを、Gmail のフィルターでゴミ箱へ移します（設定のアカウントの「ブロック」と同じです）。
      </p>
      <BlockOptions value={choice} onChange={setChoice} />
      {blockable.length < rooms.length && <p className="text-xs text-faint mt-3">グループなどブロックできないチャット（{rooms.length - blockable.length}件）は対象外です。</p>}
      <p className="text-xs text-faint mt-3">解除は設定のアカウントの「ブロック」からできます。</p>
    </SheetPage>
  );
}
