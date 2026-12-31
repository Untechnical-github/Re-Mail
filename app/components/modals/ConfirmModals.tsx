import { useEffect, useState, type ReactNode } from "react";
import { Button, LoadFailed, LoadingNote, SettingsGroup, SheetFooter, SheetPage, SubSheet, ToggleRow } from "../kit";
import { isActionBoxRestricted, getFindBarBoxKey } from "../../lib/filterMatch";
import { type RoomKeyStr } from "../../lib/roomKey";
import { inSelectedBoxes, moveConfirmText, unarchiveConfirmText } from "../../lib/boxSummary";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import type { ActionFlow } from "./actionFlow";

// 確認画面の左のボタン（やめる。2026-12-31 本人指示で全部の確認画面に付けた）。この確認だけを閉じる（検索の中では ← と同じ）
const CANCEL = "キャンセル";
export const cancelOf = (flow: ActionFlow) => flow.nav.onBack ?? flow.nav.onClose;
export const CancelButton = ({ onClick }: { onClick?: () => void }) => <Button variant="ghost" onClick={onClick}>{CANCEL}</Button>;

// チャット単位の場所の選択・確認の画面：表示範囲のそのチャットのメール全体を集め終えるまでは「読み込み中」、集められなければ
// 「メールの読み込みに失敗しました」と「再試行」を出す（中身は集め終えてから。件数は集めた実件数。useChatCollect.ts。2026-12-29 本人指示）。
// 集めるのは画面を開いたときに1回だけで、確認の画面では同じものを使う（確認のあとに集め直さない）
export function ChatCollectGate({ app, flow, title, button, children }: { app: MailAppHook; flow: ActionFlow; title: string; button: string; children: ReactNode }) {
  const { modal } = flow;
  const isChat = modal.targetMode === "chat";
  const rooms = modal.targets as RoomKeyStr[];
  const collection = isChat ? app.actions.collectionFor(rooms, flow.extra) : null;
  const missing = isChat && !collection;
  useEffect(() => {
    if (missing) app.actions.startCollection(rooms, flow.extra);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 集めたものが無いときだけ始める（対象・関数は描画ごとに作り直されるため入れない）
  }, [missing]);
  if (!isChat || collection?.status === "ok") return <>{children}</>;
  return (
    <SheetPage title={title} {...flow.nav} footer={<SheetFooter><CancelButton onClick={cancelOf(flow)} /><Button disabled>{button}</Button></SheetFooter>}>
      {collection?.status === "error"
        ? <LoadFailed target="メール" onRetry={() => app.actions.startCollection(rooms, flow.extra)} />
        : <LoadingNote />}
    </SheetPage>
  );
}

// 確認のモーダルで、選んだチャット／メッセージのうち、選んだ場所のメール（チャットのとき。lib/boxSummary.ts）。
// 対象のメールは flow から引く（一覧・トークと検索の結果で同じ部品。actionFlow.ts）
function actionableInBoxes(app: MailAppHook, flow: ActionFlow): Email[] {
  const { modal } = flow;
  return inSelectedBoxes(flow.emails(modal.targets, modal.targetMode), modal.boxes, app.auth?.session?.user?.email || "");
}

// 削除の確認（ほかのモーダルと共通。2026-12-16。× は常に出し、主ボタンは中央。設定・検索の中では ← でこの確認だけを閉じ、× で全体を閉じる。
// closeSelfOnly のときは × でもこの確認だけを閉じ、下の設定は残す＝フィルター削除。2026-12-17）
export function DeleteConfirmModal({ open, title, message, onClose, onDelete, closeSelfOnly = false }: {
  open: boolean; title: string; message: string; onClose: () => void; onDelete: () => void; closeSelfOnly?: boolean;
}) {
  return (
    <SubSheet open={open} onClose={onClose} label={title} z="z-[70]" closeSelfOnly={closeSelfOnly}
      footer={<SheetFooter><CancelButton onClick={onClose} /><Button variant="danger" onClick={() => { onClose(); onDelete(); }}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 leading-relaxed">{message}</p>
    </SubSheet>
  );
}

// 削除の確認（「受信箱2件、アーカイブ3件のメールをゴミ箱に移動します。」だけを出す。0件の場所は出さない。2026-12-25 本人指示）
export function ConfirmDeleteModal({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  return <ChatCollectGate app={app} flow={flow} title="メールを削除" button="削除する"><ConfirmDeleteBody app={app} flow={flow} /></ChatCollectGate>;
}
function ConfirmDeleteBody({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  // 対象はゴミ箱にないメール（送ったメールも 2026-12-14 から削除できる。場所の分け方は getFindBarBoxKey）。チャットは選択画面で選んだ場所だけ
  const liveEmails = actionableInBoxes(app, flow).filter(e => !isActionBoxRestricted("delete", getFindBarBoxKey(e)));
  return (
    <SheetPage title="メールを削除" {...flow.nav}
      footer={<SheetFooter><CancelButton onClick={cancelOf(flow)} /><Button variant="danger" disabled={liveEmails.length === 0} onClick={flow.run}>削除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">{moveConfirmText(liveEmails, "ゴミ箱")}</p>
    </SheetPage>
  );
}

// メールのアーカイブの確認（Gmail の「アーカイブ」と同じ。その1通だけを動かし、チャットは一覧に残る）
export function ConfirmArchiveModal({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  if (flow.modal.targetMode === "chat") return <ChatCollectGate app={app} flow={flow} title="メールをアーカイブ" button="アーカイブする"><ChatArchiveConfirm app={app} flow={flow} /></ChatCollectGate>;
  const archivable = actionableInBoxes(app, flow).filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e)));

  return (
    <SheetPage title="メールをアーカイブ" {...flow.nav}
      footer={<SheetFooter><CancelButton onClick={cancelOf(flow)} /><Button disabled={archivable.length === 0} onClick={flow.run}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-0 leading-relaxed">{moveConfirmText(archivable, "アーカイブ")}</p>
    </SheetPage>
  );
}

// チャットのアーカイブの確認（削除と同じく場所ごとの選択画面のあと。2026-12-25 本人指示）。
// 件数と動かすメールは、集めた表示範囲のそのチャットのメール全体のうち選んだ場所のもの（読み込んでいないものも。2026-12-29 本人指示）。
// 選べる場所をすべて選んだときだけ「新着メールもアーカイブする」を出し、オンなら、これから届くメールも Gmail のフィルターでアーカイブさせる
// （既定オン。フィルターの説明は出さない。2026-12-25 本人指示。useChatArchive の archiveChats）。一部の場所だけならフィルターは作らない（runConfirmedAction）。
function ChatArchiveConfirm({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  const { modal } = flow;
  const rooms = modal.targets as RoomKeyStr[];
  const all = modal.allBoxes !== false;
  const [future, setFuture] = useState(true);
  const archivable = actionableInBoxes(app, flow).filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e)));
  const run = () => { if (all) { flow.finish(); void app.actions.archiveChats(rooms, future, archivable); } else flow.run(); };
  return (
    <SheetPage title="メールをアーカイブ" {...flow.nav}
      footer={<SheetFooter><CancelButton onClick={cancelOf(flow)} /><Button disabled={!all && archivable.length === 0} onClick={run}>アーカイブする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-3 leading-relaxed">{moveConfirmText(archivable, "アーカイブ")}</p>
      {all && (
        <SettingsGroup className="mb-3">
          <ToggleRow title="新着メールもアーカイブする" checked={future} onChange={setFuture} />
        </SettingsGroup>
      )}
    </SheetPage>
  );
}

// アーカイブの解除の確認：「3件のメールを受信箱に移動します。」（実件数。0件の行き先は出さない。lib/boxSummary.ts。2026-12-25 本人指示）。
// メール（アーカイブタブのアクションバー。2026-12-17）は、選んだアーカイブ済みのメールだけを受信箱・送信済みへ戻す（チャットのフィルターは消さない）。
// チャットは、集めた表示範囲のそのチャットのアーカイブ済みのメール（読み込んでいないものも）を受信箱に戻す（件数はその実件数。2026-12-29 本人指示）。
// そのチャットに新着メールをアーカイブするフィルター（以前の継続ルールの行も）があるときだけ「新着メールをアーカイブする」を出し、
// オフ（既定）ならフィルターを消し、オンなら残す
export function ConfirmUnarchiveModal({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  return <ChatCollectGate app={app} flow={flow} title="アーカイブを解除" button="解除する"><ConfirmUnarchiveBody app={app} flow={flow} /></ChatCollectGate>;
}
function ConfirmUnarchiveBody({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  const { modal } = flow;
  const rooms = modal.targets as RoomKeyStr[];
  const isArchivedMail = (e: Email) => !e.id.startsWith("fake-") && getFindBarBoxKey(e) === "archive";
  const archived = flow.emails(modal.targets, modal.targetMode).filter(isArchivedMail);
  const hasFilter = modal.targetMode !== "msg" && rooms.some(r => app.actions.isArchivedRoom(r));
  const [keepFilter, setKeepFilter] = useState(false);
  const run = () => {
    if (modal.targetMode === "msg") { flow.run(); return; }
    // チャットごとの集めたアーカイブ済みのメール（フィルターを消せなかったチャットのメールは動かさないため、チャットごとに渡す）
    const byRoom = new Map(rooms.map(r => [r, flow.emails([r], "chat").filter(isArchivedMail)] as const));
    flow.finish();
    void app.actions.unarchiveChats(rooms, hasFilter && keepFilter, byRoom);
  };
  return (
    <SheetPage title="アーカイブを解除" {...flow.nav}
      footer={<SheetFooter><CancelButton onClick={cancelOf(flow)} /><Button disabled={modal.targetMode === "msg" && archived.length === 0} onClick={run}>解除する</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 mb-3 leading-relaxed">{unarchiveConfirmText(archived)}</p>
      {hasFilter && (
        <SettingsGroup>
          <ToggleRow title="新着メールをアーカイブする" checked={keepFilter} onChange={setKeepFilter} />
        </SettingsGroup>
      )}
    </SheetPage>
  );
}

// ログアウトの確認（設定・アカウントメニューで共通。他の確認画面と同じ SubSheet で、ボタンは「キャンセル」と「ログアウト」。閉じればログアウトしない。2026-12-26 本人指示）
export function LogoutConfirm({ message, onLogout, onClose }: { message: string; onLogout: () => void; onClose: () => void }) {
  return (
    <SubSheet open onClose={onClose} label="ログアウト" z="z-[70]" closeSelfOnly
      footer={<SheetFooter><CancelButton onClick={onClose} /><Button variant="danger" onClick={onLogout}>ログアウト</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 leading-relaxed">{message}</p>
    </SubSheet>
  );
}

// 翻訳をオンにするときの確認（オフから自動・ボタンに変えるときだけ。ほかの確認画面と同じ SubSheet。「キャンセル」・× で閉じればオフのまま。2026-12-31 本人指示）
export function TranslateConfirm({ onEnable, onClose }: { onEnable: () => void; onClose: () => void }) {
  return (
    <SubSheet open onClose={onClose} label="翻訳" z="z-[70]" closeSelfOnly
      footer={<SheetFooter><CancelButton onClick={onClose} /><Button onClick={onEnable}>オンにする</Button></SheetFooter>}>
      <p className="text-sm text-fg-3 leading-relaxed">データはMicrosoftに送信されます</p>
    </SubSheet>
  );
}
