// 削除・アーカイブ・アーカイブの解除・移動の流れ（場所の選択 CategorizedActionSelect → 確認 ConfirmModals）を、
// 一覧・トーク（アプリのモーダル）と検索の結果（検索の画面の上に重ねるシート）で同じ部品のまま動かすための行き来と実行。
// 画面の部品はこれだけを使い、アプリのモーダルの状態（state.modal）には直接触らない（2026-12-25 本人指示で検索の専用の確認を廃止）
import type { MailAppHook } from "../../hooks/useMailApp";
import type { MoveGroup } from "../../lib/mailboxOps";
import type { Email } from "../../types/email";
import type { ModalState } from "../../types/mail";

export type ActionStep = NonNullable<ModalState>;

export type ActionFlow = {
  // 今の画面（場所の選択・確認）
  modal: ActionStep;
  // 次の画面へ（場所の選択 → 確認）
  go: (next: ActionStep) => void;
  // 見出しの ← ／ ×
  nav: { onBack?: () => void; onClose?: () => void };
  // 対象のメール（チャットはそのチャットに表示されているメール、メールはそのメールの写し）
  emails: (targets: string[], targetMode: string) => Email[];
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
  return {
    modal,
    go: (next) => a.setModal(next),
    nav: { onClose: a.safeBack },
    emails: (targets, targetMode) => a.getActionableEmails(targets, targetMode),
    msgCopy: (id) => a.messageCopy(id),
    setTargets: (ids) => a.setSelectedIds(ids),
    run: () => { void a.executeConfirmedAction(); },
    move: (groups) => { void a.executeBatchMove(groups); },
    finish: a.exitAfterAction,
  };
}
