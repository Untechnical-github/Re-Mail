import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import type { ActionFlow } from "./actionFlow";
import type { MoveGroup } from "../../lib/mailboxOps";
import { Button, Checkbox, RadioGroup, SheetFooter, SheetPage } from "../kit";
import { BOX_KEY_TO_LABEL, getFindBarBoxKey } from "../../lib/filterMatch";
import { BOX_SELECTION_SEP, boxSelectionKey } from "../../lib/boxSummary";
import { CancelButton, cancelOf, ChatCollectGate } from "./ConfirmModals";

// 選択アイテムを場所別チェックボックス（件数表示）で確認させる中間モーダル。
// 選択肢は他の画面と同じ共通部品（Checkbox・RadioGroup）を枠で囲まずに並べる（∨の欄のカードに入れない。2026-12-25 本人指示）。
// 移動はアーカイブ・削除と同じく確認画面を挟み、確認画面では移動先だけを選べる（場所は文字で出すだけ）。
// 一覧・トークと検索の結果で同じ部品・同じ流れ（行き来と実行は flow。actionFlow.ts）。
// チャットの件数は、表示範囲のそのチャットのメール全体を集めた実件数（集め終えるまでは「読み込み中」。ChatCollectGate。2026-12-29 本人指示）
const SELECT_TITLE: Record<string, string> = {
  archive: "アーカイブするメールを選択",
  delete: "削除するメールを選択",
  move: "移動するメールを選択",
};
export function CategorizedActionSelect({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  return (
    <ChatCollectGate app={app} flow={flow} title={SELECT_TITLE[flow.modal.action as string] ?? ""} button="次へ">
      <CategorizedActionSelectBody app={app} flow={flow} />
    </ChatCollectGate>
  );
}
function CategorizedActionSelectBody({ app, flow }: { app: MailAppHook; flow: ActionFlow }) {
  const { modal } = flow;
  const action = modal.action as "archive" | "delete" | "move";
  const targetMode = modal.targetMode as "chat" | "msg";
  const targets = modal.targets as string[];

  const { roomAccountEmail } = app.actions;
  const { linkedAccounts } = app.state;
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

  // チャットのメール：集めた表示範囲のメール全体（ボタンを押していない・非表示の場所のものは入っていない。flow.emails）
  const chatMails = (chatId: string): Email[] => flow.emails([chatId], "chat");

  // アカウント×場所ごとの件数と対象IDを計算する（連携アカウントのチャット/メッセージが混ざっていても、
  // アカウントごとに独立して保存場所を確認・選択できるようにするため）
  const boxCounts: Record<string, number> = {};
  const boxChatIds: Record<string, string[]> = {};
  const boxMsgIds: Record<string, string[]> = {};
  // メールの対象（targets の1件）→ そのメールの写し（検索では targets がアカウント入りの印なので、移すときは写しの ID を使う）
  const msgOf = new Map<string, Email>();
  const seenAccounts = new Set<string>();

  if (targetMode === "chat") {
    // 同じメールが複数のチャットに入っていても（送ったメール・グループ）、アカウント×場所ごとに1通に数える
    const counted: Record<string, Set<string>> = {};
    targets.forEach(chatId => {
      const account = roomAccountEmail(chatId) || mainEmail;
      seenAccounts.add(account);
      const seen = new Set<string>();
      chatMails(chatId).forEach((email) => {
        const key = boxKey(account, getEmailBox(email));
        if (!counted[key]) { counted[key] = new Set(); boxChatIds[key] = []; }
        counted[key].add(email.id);
        boxCounts[key] = counted[key].size;
        if (!seen.has(key)) { seen.add(key); boxChatIds[key].push(chatId); }
      });
    });
  } else {
    targets.forEach(msgId => {
      // 開いているチャットのアカウントの写し（ID だけで引くと、同じ ID のほかのアカウントのメールの場所・アカウントで数えてしまう）
      const msg = flow.msgCopy(msgId);
      if (!msg) return;
      msgOf.set(msgId, msg);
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
  // 移動の確認画面（場所の選択のあと。2026-12-25）
  const [moveConfirm, setMoveConfirm] = useState(false);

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
  const moveReady = action !== "move" || !moveConfirm || checkedBoxes.filter(key => !isBoxRestricted(boxOf(key))).every(key => !!boxDestinations[key]);
  const canProceed = totalCheckedCount > 0 && moveReady;

  const handleNext = () => {
    if (!canProceed) return;
    const filteredTargets = getFilteredTargets();
    flow.setTargets(filteredTargets);

    if (action === "move" && !moveConfirm) { setMoveConfirm(true); return; }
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
          (boxMsgIds[key] || []).forEach(t => { const m = msgOf.get(t); if (m) ids.push(m.id); });
        } else {
          (boxChatIds[key] || []).forEach((chatId: string) => {
            chatMails(chatId).filter((e) => getEmailBox(e) === box).forEach((e) => ids.push(e.id));
          });
        }
        if (ids.length > 0) groups.push({ ids: [...new Set(ids)], destination: dest, account });
      });
      flow.move(groups);
      return;
    }

    // チャットは選んだ場所も渡す（確認の件数と、実際に動かすメールをその場所に絞る）
    const allSelectable = allAvailableKeys.filter(key => !isBoxRestricted(boxOf(key)));
    const boxInfo = targetMode === "chat" ? { boxes: [...checkedBoxes], allBoxes: allSelectable.every(key => checkedBoxes.includes(key)) } : {};
    if (action === "archive") {
      flow.go({ type: "confirm_archive", targetMode, targets: filteredTargets, ...boxInfo });
    } else if (action === "delete") {
      flow.go({ type: "confirm_delete", targetMode, targets: filteredTargets, ...boxInfo });
    }
  };

  const actionTitle = SELECT_TITLE;
  const showAccounts = accounts.length > 1;
  // 対象が複数アカウントにまたがる場合だけアカウント見出しを表示する（単一アカウントなら見出しなし）
  const accountTitle = (account: string) => showAccounts && <div className="text-xs font-bold text-muted mb-1.5 px-3 break-all">{account}</div>;

  if (moveConfirm) {
    const movable = checkedBoxes.filter(key => !isBoxRestricted(boxOf(key)));
    return (
      <SheetPage title="メールを移動" {...flow.nav}
        footer={<SheetFooter><Button onClick={handleNext} disabled={!canProceed}>移動する</Button></SheetFooter>}>
        {movable.map((key, i) => {
          const box = boxOf(key);
          const account = key.slice(0, key.lastIndexOf(KEY_SEP));
          return (
            <section key={key} className={i > 0 ? "mt-4" : ""}>
              {/* 場所は押せない見出し（選べるのは移動先だけ） */}
              <div className="text-xs font-bold text-muted mb-1.5 px-3 break-all">{showAccounts ? `${account} の` : ""}{BOX_LABELS[box]}の移動先</div>
              <RadioGroup<string> label={`${BOX_LABELS[box]}の移動先`} value={boxDestinations[key] ?? ""} onChange={(d) => setBoxDest(key, d)}
                options={MOVE_DEST_BOXES.map(dest => ({ value: dest, label: BOX_LABELS[dest], disabled: dest === box }))} />
            </section>
          );
        })}
      </SheetPage>
    );
  }

  return (
    <SheetPage title={actionTitle[action]} {...flow.nav}
      footer={<SheetFooter><CancelButton onClick={cancelOf(flow)} /><Button onClick={handleNext} disabled={!canProceed}>次へ</Button></SheetFooter>}>
      {/* 「〇〇を場所ごとに表示しています。対象にする場所を選んでください」の説明は出さない（2026-12-25 本人指示） */}
      {accounts.map((account, i) => {
        const boxesForAccount = availableKeysByAccount[account];
        if (boxesForAccount.length === 0) return null;
        return (
          <section key={account} className={i > 0 ? "mt-4" : ""}>
            {accountTitle(account)}
            {/* 行は共通のチェックボックス（Checkbox）をそのまま並べる（行の高さ・行の間の空白・印を出さない設定の見た目も他の画面と同じ） */}
            <div role="group" aria-label={`${account} の場所`} className="flex flex-col">
              {boxesForAccount.map(box => {
                const key = boxKey(account, box);
                const restricted = isBoxRestricted(box);
                const count = boxCounts[key] || 0;
                return (
                  <Checkbox key={key} checked={checkedBoxes.includes(key)} disabled={restricted} onChange={() => toggleBox(key)}
                    label={<span className="flex items-center gap-3">
                      <span className="flex-1 min-w-0">{BOX_LABELS[box]}</span>
                      {restricted && <span className="text-xs text-dim">対象外</span>}
                      <span className={`font-bold ${restricted ? "text-dim" : "text-primary"}`}>{count}件</span>
                    </span>} />
                );
              })}
            </div>
          </section>
        );
      })}

      {allAvailableKeys.length === 0 && (
        <div className="text-faint text-sm text-center py-4">対象のメールはありません</div>
      )}
    </SheetPage>
  );
}
