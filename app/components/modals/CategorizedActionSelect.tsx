import { useState } from "react";
import type { RoomKeyStr } from "../../lib/roomKey";
import { isShownEmail } from "../../lib/visibleBoxes";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import type { ModalState } from "../../types/mail";
import type { MoveGroup } from "../../lib/mailboxOps";
import { Button, CHOICE_TEXT, CheckMark, RadioGroup, SettingsGroup, SheetFooter, SheetPage, choiceRowClass, useChoiceMarks } from "../kit";
import { BOX_KEY_TO_LABEL, getFindBarBoxKey } from "../../lib/filterMatch";
import { BOX_SELECTION_SEP, boxSelectionKey } from "../../lib/boxSummary";

// 選択アイテムを場所別チェックボックス（件数表示）で確認させる中間モーダル
export function CategorizedActionSelect({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const action = modal.action as "archive" | "delete" | "move";
  const targetMode = modal.targetMode as "chat" | "msg";
  const targets = modal.targets as string[];

  const { groupedEmails } = app.computed;
  const { setModal, setSelectedIds, safeBack, executeBatchMove, roomAccountEmail } = app.actions;
  const { revealedCrossPrompts, visibleBoxes, linkedAccounts } = app.state;
  const mainEmail: string = app.auth?.session?.user?.email || "";

  const BOX_LABELS: Record<string, string> = {
    INBOX: "受信箱", ARCHIVE: "アーカイブ", SENT: "送信済み", SPAM: "迷惑メール", TRASH: "ゴミ箱"
  };
  // 移動先（2026-12-19 にアーカイブを追加。チャットを移すだけで、これから届くメールのフィルターは作らない。作るのはチャットの「アーカイブ」）
  const MOVE_DEST_BOXES = ["INBOX", "ARCHIVE", "SPAM", "TRASH"];
  const BOX_ORDER = ["INBOX", "ARCHIVE", "SENT", "SPAM", "TRASH"];
  // アカウント×保存場所を1つのキーにまとめる（このコンポーネント内だけのローカルなUI用キーのため、
  // roomKey.tsのencodeRoomKeyとは無関係の単純な区切り文字で構わない）
  // （確認画面で選んだ場所に絞るため lib/boxSummary.ts と同じ形にする）
  const KEY_SEP = BOX_SELECTION_SEP;
  const boxKey = boxSelectionKey;
  const boxOf = (key: string) => key.slice(key.lastIndexOf(KEY_SEP) + KEY_SEP.length);

  const isBoxRestricted = (box: string): boolean => {
    // アーカイブはアーカイブ済み、削除はゴミ箱、移動は送信済みのメールには使えない（filterMatch.ts の isActionBoxRestricted と同じ）
    if (action === "archive") return box === "ARCHIVE";
    if (action === "delete") return box === "TRASH";
    if (action === "move") return box === "SENT";
    return false;
  };

  // 場所の判定は filterMatch.ts の getFindBarBoxKey と同じ（ゴミ箱・迷惑メールは送信済みより優先、送信済みは受信箱・アーカイブより優先）
  const getEmailBox = (email: Email): string => BOX_KEY_TO_LABEL[getFindBarBoxKey(email)];

  // ボタン状態（未読み込み）の他の場所のメールを除外: 現在のフィルターに合うか明示的に読み込んだものだけ対象
  const isRevealedEmail = (email: Email): boolean => isShownEmail(email, visibleBoxes, revealedCrossPrompts);

  // アカウント×場所ごとの件数と対象IDを計算する（連携アカウントのチャット/メッセージが混ざっていても、
  // アカウントごとに独立して保存場所を確認・選択できるようにするため）
  const boxCounts: Record<string, number> = {};
  const boxChatIds: Record<string, string[]> = {};
  const boxMsgIds: Record<string, string[]> = {};
  const seenAccounts = new Set<string>();

  if (targetMode === "chat") {
    targets.forEach(chatId => {
      const account = roomAccountEmail(chatId) || mainEmail;
      seenAccounts.add(account);
      const emails = groupedEmails[chatId as RoomKeyStr] || [];
      const seen = new Set<string>();
      emails.filter(isRevealedEmail).forEach((email) => {
        const key = boxKey(account, getEmailBox(email));
        if (!boxCounts[key]) { boxCounts[key] = 0; boxChatIds[key] = []; }
        boxCounts[key]++;
        if (!seen.has(key)) { seen.add(key); boxChatIds[key].push(chatId); }
      });
    });
  } else {
    targets.forEach(msgId => {
      // 開いているチャットのアカウントの写し（ID だけで引くと、同じ ID のほかのアカウントのメールの場所・アカウントで数えてしまう）
      const msg = app.actions.messageCopy(msgId);
      if (!msg) return;
      const account = msg.accountId || mainEmail;
      seenAccounts.add(account);
      const key = boxKey(account, getEmailBox(msg));
      if (!boxCounts[key]) { boxCounts[key] = 0; boxMsgIds[key] = []; }
      boxCounts[key]++;
      boxMsgIds[key].push(msgId);
    });
  }

  // メインアカウントを先頭に、連携アカウントは連携順で並べる（対象に含まれるものだけ）
  const accounts = [mainEmail, ...(linkedAccounts as string[])].filter(a => seenAccounts.has(a));
  const availableKeysByAccount: Record<string, string[]> = {};
  accounts.forEach(account => {
    availableKeysByAccount[account] = BOX_ORDER.filter(box => (boxCounts[boxKey(account, box)] || 0) > 0);
  });
  const allAvailableKeys = accounts.flatMap(account => availableKeysByAccount[account]!.map(box => boxKey(account, box)));

  const [checkedBoxes, setCheckedBoxes] = useState<string[]>(() =>
    allAvailableKeys.filter(key => !isBoxRestricted(boxOf(key)))
  );

  // 移動アクション用: アカウント×場所ごとの移動先（key=source、value=destination box）
  const [boxDestinations, setBoxDestinations] = useState<Record<string, string>>({});
  const marks = useChoiceMarks();

  const toggleBox = (key: string) => {
    if (isBoxRestricted(boxOf(key))) return;
    setCheckedBoxes(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  };

  const setBoxDest = (key: string, dest: string) => {
    setBoxDestinations(prev => ({ ...prev, [key]: dest }));
  };

  const getFilteredTargets = (): string[] => {
    if (targetMode === "chat") {
      const chatSet = new Set<string>();
      checkedBoxes.forEach(key => (boxChatIds[key] || []).forEach(id => chatSet.add(id)));
      return Array.from(chatSet);
    } else {
      const ids: string[] = [];
      checkedBoxes.forEach(key => ids.push(...(boxMsgIds[key] || [])));
      return ids;
    }
  };

  const totalCheckedCount = checkedBoxes.reduce((sum, key) => sum + (boxCounts[key] || 0), 0);
  const moveReady = action !== "move" || checkedBoxes.filter(key => !isBoxRestricted(boxOf(key))).every(key => !!boxDestinations[key]);
  const canProceed = totalCheckedCount > 0 && moveReady;

  const handleNext = () => {
    if (!canProceed) return;
    const filteredTargets = getFilteredTargets();
    setSelectedIds(filteredTargets);

    if (action === "move") {
      // 場所別移動先でグループ化し、直接実行
      // アカウント×場所ごとに、そのアカウントとして移す（同じ ID のほかのアカウントのメールを動かさない）
      const groups: MoveGroup[] = [];
      checkedBoxes.forEach(key => {
        const dest = boxDestinations[key];
        if (!dest) return;
        const box = boxOf(key);
        const account = key.slice(0, key.lastIndexOf(KEY_SEP));
        const ids: string[] = [];
        if (targetMode === "msg") {
          ids.push(...(boxMsgIds[key] || []));
        } else {
          (boxChatIds[key] || []).forEach((chatId: string) => {
            const emails = groupedEmails[chatId as RoomKeyStr] || [];
            emails.filter((e) => getEmailBox(e) === box && isRevealedEmail(e)).forEach((e) => ids.push(e.id));
          });
        }
        if (ids.length > 0) groups.push({ ids, destination: dest, account });
      });
      executeBatchMove(groups);
      return;
    }

    // チャットは選んだ場所も渡す（確認の件数と、実際に動かすメールをその場所に絞る）
    const allSelectable = allAvailableKeys.filter(key => !isBoxRestricted(boxOf(key)));
    const boxInfo = targetMode === "chat" ? { boxes: [...checkedBoxes], allBoxes: allSelectable.every(key => checkedBoxes.includes(key)) } : {};
    if (action === "archive") {
      setModal({ type: "confirm_archive", targetMode, targets: filteredTargets, ...boxInfo });
    } else if (action === "delete") {
      setModal({ type: "confirm_delete", targetMode, targets: filteredTargets, ...boxInfo });
    }
  };

  const actionTitle: Record<string, string> = {
    archive: "アーカイブするメールを選択",
    delete: "削除するメールを選択",
    move: "移動するメールを選択",
  };

  return (
    <SheetPage title={actionTitle[action]} onClose={safeBack}
      footer={<SheetFooter><Button onClick={handleNext} disabled={!canProceed}>{action === "move" ? `移動する (${totalCheckedCount}件)` : targetMode === "chat" ? "次へ" : `次へ (${totalCheckedCount}件)`}</Button></SheetFooter>}>
      <p className="text-xs text-muted leading-relaxed mb-4 px-1">
        {targetMode === "chat" ? "選択チャット内の読み込み済みメール" : "選択メッセージ"}を場所ごとに表示しています。対象にする場所を選んでください。
      </p>

      {accounts.map(account => {
        const boxesForAccount = availableKeysByAccount[account];
        if (boxesForAccount.length === 0) return null;
        return (
          // 対象が複数アカウントにまたがる場合だけアカウント見出しを表示する（単一アカウントなら見出しなし）
          <SettingsGroup key={account} title={accounts.length > 1 ? account : undefined}>
            {boxesForAccount.map(box => {
              const key = boxKey(account, box);
              const restricted = isBoxRestricted(box);
              const checked = checkedBoxes.includes(key);
              const count = boxCounts[key] || 0;
              const selectedDest = boxDestinations[key];
              return (
                <div key={key}>
                  {/* 行の形は共通の選択の行（choiceRowClass）。右の件数・対象外だけこの画面の要素 */}
                  <button type="button" role="checkbox" aria-checked={checked} disabled={restricted} onClick={() => toggleBox(key)}
                    className={`${choiceRowClass(marks, checked)} ${restricted ? "cursor-not-allowed" : ""}`}>
                    {marks && <CheckMark state={checked} />}
                    <span className={CHOICE_TEXT}>{BOX_LABELS[box]}</span>
                    {restricted && <span className="text-xs text-dim">対象外</span>}
                    <span className={`font-bold ${restricted ? "text-dim" : "text-primary"}`}>{count}件</span>
                  </button>

                  {/* 移動アクションでチェック済みの場合: 移動先を選ぶ */}
                  {action === "move" && checked && !restricted && (
                    <div className="pl-9 pb-2">
                      <div className="px-3 text-xs text-muted mb-1">移動先</div>
                      <RadioGroup<string> label={`${BOX_LABELS[box]}の移動先`} value={selectedDest ?? ""} onChange={(d) => setBoxDest(key, d)}
                        options={MOVE_DEST_BOXES.map(dest => ({ value: dest, label: BOX_LABELS[dest], disabled: dest === box }))} />
                      {!selectedDest && <div className="px-3 text-xs text-pin mt-1">移動先を選んでください</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </SettingsGroup>
        );
      })}

      {allAvailableKeys.length === 0 && (
        <div className="text-faint text-sm text-center py-4">読み込まれたメールがありません</div>
      )}
    </SheetPage>
  );
}
