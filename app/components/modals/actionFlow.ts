// 削除・アーカイブ・アーカイブの解除・移動の流れ（場所の選択 CategorizedActionSelect → 確認 ConfirmModals）を、
// 一覧・トーク（アプリのモーダル）と検索の結果（検索の画面の上に重ねるシート）で同じ部品のまま動かすための行き来と実行。
// 画面の部品はこれだけを使い、アプリのモーダルの状態（state.modal）には直接触らない（2026-12-25 本人指示で検索の専用の確認を廃止）
import type { MailAppHook } from "../../hooks/useMailApp";
import type { MoveGroup } from "../../lib/mailboxOps";
import type { Email } from "../../types/email";
import type { ModalState } from "../../types/mail";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { FindBarBoxKey } from "../../lib/filterMatch";
import { withArchive } from "../../lib/chatCollect";

export type ActionStep = NonNullable<ModalState>;

export type ActionFlow = {
  // 今の画面（場所の選択・確認）
  modal: ActionStep;
  // 次の画面へ（場所の選択 → 確認）
  go: (next: ActionStep) => void;
  // 見出しの ← ／ ×
  nav: { onBack?: () => void; onClose?: () => void };
  // 対象のメール（チャットは集めた表示範囲のそのチャットのメール全体〔集め終えるまでは表示されているメール〕、メールはそのメールの写し）
  emails: (targets: string[], targetMode: string) => Email[];
  // チャットの表示範囲に足す場所（一覧・トークは場所のタブ、検索は指定した場所。lib/chatCollect.ts）
  extra: FindBarBoxKey[];
  msgCopy: (id: string) => Email | undefined;
  // 場所の選択で絞った対象を、一覧の選択にも映す（検索では何もしない）
  setTargets: (ids: string[]) => void;
  // 確認した操作を行って流れを終える
  run: () => void;
  move: (groups: MoveGroup[]) => void;
  // 流れを終える（チャットのアーカイブ・解除のように、呼ぶ側が自分で Gmail に送るとき）
  finish: () => void;
};

// アプリのモーダル（一覧・トークの選択モードのアクションバー・行のスワイプ）で使う流れ
export function appActionFlow(app: MailAppHook, modal: ActionStep): ActionFlow {
  const a = app.actions;
  // アーカイブの解除だけは、表示設定・タブによらずアーカイブ済みのメール全体が対象（withArchive）
  const extra = modal.type === "confirm_unarchive" ? withArchive(a.chatScopeExtra) : a.chatScopeExtra;
  const emails = (targets: string[], targetMode: string) =>
    (targetMode === "chat" ? a.collectedMail(targets as RoomKeyStr[], extra) : null) ?? a.getActionableEmails(targets, targetMode);
  return {
    modal,
    go: (next) => a.setModal(next),
    nav: { onClose: a.safeBack },
    emails,
    extra,
    msgCopy: (id) => a.messageCopy(id),
    setTargets: (ids) => a.setSelectedIds(ids),
    // チャットは集めたメールのうち選んだ場所のものだけを動かす（確認のあとに集め直さない）
    run: () => { void a.executeConfirmedAction(modal.targetMode === "chat" ? emails(modal.targets, "chat") : undefined); },
    move: (groups) => { void a.executeBatchMove(groups); },
    finish: a.exitAfterAction,
  };
}
