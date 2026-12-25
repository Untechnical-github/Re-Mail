import { useState } from "react";
import { Button, SettingsGroup, SheetFooter, SheetPage, SubSheet, ToggleRow } from "../kit";
import { isActionBoxRestricted, getFindBarBoxKey } from "../../lib/filterMatch";
import { type RoomKeyStr } from "../../lib/roomKey";
import { inSelectedBoxes, moveConfirmText, unarchiveConfirmText } from "../../lib/boxSummary";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import type { ActionFlow } from "./actionFlow";

// 確認のモーダルで、選んだチャット／メッセージのうち、選んだ場所のメール（チャットのとき。lib/boxSummary.ts）。
// 対象のメールは flow から引く（一覧・トークと検索の結果で同じ部品。actionFlow.ts）
function actionableInBoxes(app: MailAppHook, flow: ActionFlow): Email[] {
  const { modal } = flow;
  return inSelectedBoxes(flow.emails(modal.targets, modal.targetMode), modal.boxes, app.auth?.session?.user?.email || "");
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
export function ConfirmDeleteModal({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  // 対象はゴミ箱にないメール（送ったメールも 2026-12-14 から削除できる。場所の分け方は getFindBarBoxKey）。チャットは選択画面で選んだ場所だけ
  const liveEmails = actionableInBoxes(app, flow).filter(e => !isActionBoxRestricted("delete", getFindBarBoxKey(e)));
  return (
    <SheetPage title="削除の確認" {...flow.nav}
      footer={<SheetFooter><Button variant="danger" disabled={liveEmails.length === 0} onClick={flow.run}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">{moveConfirmText(liveEmails, "ゴミ箱")}</p>
    </SheetPage>
  );
}

// メールのアーカイブの確認（Gmail の「アーカイブ」と同じ。その1通だけを動かし、チャットは一覧に残る）
export function ConfirmArchiveModal({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  if (flow.modal.targetMode === "chat") return <ChatArchiveConfirm app={app} flow={flow} />;
  const archivable = actionableInBoxes(app, flow).filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e)));

  return (
    <SheetPage title="アーカイブ" {...flow.nav}
      footer={<SheetFooter><Button disabled={archivable.length === 0} onClick={flow.run}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">{moveConfirmText(archivable, "アーカイブ")}</p>
    </SheetPage>
  );
}

// チャットのアーカイブの確認（削除と同じく場所ごとの選択画面のあと。2026-12-25 本人指示）。
// 選べる場所をすべて選んだときだけ「新着メールもアーカイブする」を出し、今までの受信メールを（読み込んでいないものも）すべて Gmail でアーカイブする。
// オンなら、これから届くメールも Gmail のフィルターでアーカイブさせる（既定オン。フィルターの説明は出さない。2026-12-25 本人指示）。
// 一部の場所だけなら、その場所の読み込み済みのメールだけ（runConfirmedAction）。
// グループは「参加者のいずれかから」のフィルターになるので、その参加者から届いた別の話題のメール（1対1のメールも）もアーカイブされることを伝える
function ChatArchiveConfirm({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  const { modal } = flow;
  const rooms = modal.targets as RoomKeyStr[];
  const all = modal.allBoxes !== false;
  const hasGroup = rooms.some(r => !!app.state.chatConfigs[r]?.isGroup);
  const [future, setFuture] = useState(true);
  const archivable = actionableInBoxes(app, flow).filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e)));
  const run = () => { if (all) { flow.finish(); void app.actions.archiveChats(rooms, future); } else flow.run(); };
  return (
    <SheetPage title="チャットをアーカイブ" {...flow.nav}
      footer={<SheetFooter><Button disabled={!all && archivable.length === 0} onClick={run}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-3 leading-relaxed">{moveConfirmText(archivable, "アーカイブ")}</p>
      {all && (
        <SettingsGroup className="mb-3">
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

// アーカイブの解除の確認：「3件のメールを受信箱に移動します。」（実件数。0件の行き先は出さない。lib/boxSummary.ts。2026-12-25 本人指示）。
// メール（アーカイブタブのアクションバー。2026-12-17）は、選んだアーカイブ済みのメールだけを受信箱・送信済みへ戻す（チャットのフィルターは消さない）。
// チャットは、アーカイブ済みのメールをすべて受信箱に戻す（件数は読み込み済みのメール。読み込んでいないものも Gmail の検索でたどって戻す）。
// そのチャットに新着メールをアーカイブするフィルター（以前の継続ルールの行も）があるときだけ「新着メールをアーカイブする」を出し、
// オフ（既定）ならフィルターを消し、オンなら残す
export function ConfirmUnarchiveModal({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  const { modal } = flow;
  const rooms = modal.targets as RoomKeyStr[];
  // チャットは、解除で動かす読み込み済みのメール（useChatArchive の moveChatMail と同じく、表示中の場所に限らずそのチャットのアーカイブ済みのメール）
  const candidates = modal.targetMode === "msg" ? flow.emails(modal.targets, modal.targetMode) : rooms.flatMap(r => app.computed.groupedEmails[r] || []);
  const archived = candidates.filter(e => !e.id.startsWith("fake-") && getFindBarBoxKey(e) === "archive");
  const hasFilter = modal.targetMode !== "msg" && rooms.some(r => app.actions.isArchivedRoom(r));
  const [keepFilter, setKeepFilter] = useState(false);
  const run = () => {
    if (modal.targetMode === "msg") { flow.run(); return; }
    flow.finish();
    void app.actions.unarchiveChats(rooms, hasFilter && keepFilter);
  };
  return (
    <SheetPage title="アーカイブを解除" {...flow.nav}
      footer={<SheetFooter><Button disabled={modal.targetMode === "msg" && archived.length === 0} onClick={run}>解除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-3 leading-relaxed">{unarchiveConfirmText(archived)}</p>
      {hasFilter && (
        <SettingsGroup>
          <ToggleRow title="新着メールをアーカイブする" checked={keepFilter} onChange={setKeepFilter} />
        </SettingsGroup>
      )}
    </SheetPage>
  );
}

// ログアウトの確認（設定・アカウントメニューで共通。「いいえ」が左、「はい」が右。2026-12-25 本人指示）
// pad は外側の余白（アカウントの行の中に出すときは行の余白に合わせて上だけ）
export function LogoutConfirm({ message, onYes, onNo, pad = "px-4 py-3" }: { message: string; onYes: () => void; onNo: () => void; pad?: string }) {
  return (
    <div className={`${pad} text-center`}>
      <div className="text-xs text-muted mb-2">{message}</div>
      <div className="flex items-center justify-center gap-2">
        <Button size="sm" variant="secondary" onClick={onNo}>いいえ</Button>
        <Button size="sm" variant="danger" onClick={onYes}>はい</Button>
      </div>
    </div>
  );
}
