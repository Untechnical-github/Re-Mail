import { useEffect, useMemo, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";
import type { Email } from "../../types/email";
import { labelState, cycleLabelPending, displayedLabelState, selectableLabels, cleanLabelName } from "../../lib/gmailLabels";
import { LabelChoiceList, NewLabelInput } from "./shared";
import { LOADING } from "../../lib/loadRetry";
import { Button, LoadFailed, SheetFooter, SheetHeader } from "../kit";
import { type RoomKeyStr, decodeRoomKey } from "../../lib/roomKey";
import type { FindBarBoxKey } from "../../lib/filterMatch";

// メッセージの Gmail のユーザーのラベルを付け外しする画面（README §14.6 の label_edit）。
// スター・重要マークは 2026-12-20 本人指示でこの画面から外し、アクションバーのボタンにした。
// アクションバーの「ラベル」から開く。選んだメッセージすべてに当て、一部だけ付いているものは「−」で出し、押して揃える
// （一部だけ → 全部 → 無し → 元のまま）。新しいラベルの名前を打っておくと、「適用」でそのラベルを作って付ける。「適用」で Gmail に送る（applyLabelsToIds。画面は先に変え、失敗したら戻す）。
// ユーザーのラベルはアカウントごとなので、選んだメッセージのアカウントごとに分けて出す
const roomAccount = (r: RoomKeyStr) => { try { return decodeRoomKey(r).accountEmail; } catch { return ""; } };

// チャットを選んだとき（2026-12-29 本人指示）は、初期の状態は表示中の読み込み済みのメール、適用は表示範囲のそのチャットのメールすべて（applyChatLabelOp）
export function LabelEditModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { messageCopy, safeBack, exitAfterAction, getActionableEmails, chatScopeExtra } = app.actions;
  const isChat = modal.targetMode === "chat";
  const emails = useMemo(() => (isChat
    ? getActionableEmails(modal.targets, "chat", chatScopeExtra).filter(e => !e.id.startsWith("fake-"))
    : modal.targets.map(id => messageCopy(id)).filter((e): e is Email => !!e && !e.id.startsWith("fake-"))),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときの対象で決める（関数は描画ごとに作り直されるため入れない）
  [modal.targets, isChat]);
  return <LabelEditor app={app} emails={emails} rooms={isChat ? modal.targets as RoomKeyStr[] : undefined} extra={chatScopeExtra} onApplied={exitAfterAction} onCancel={() => safeBack()} />;
}

// ラベルを選ぶ中身（モーダルの枠なし）。トークの選択（LabelEditModal）と、検索結果の選択（SearchModal）で共通に使う。
// emails は対象のメール（アカウント付き）。適用したら onApplied、キャンセルなら onCancel。
// inSheet は SubSheet の中（検索結果の選択）：見出しはシートの側に任せる。どちらも適用は中央（SheetFooter。やめるときは見出しの ←。README §14.1 の見出し・フッターの決まり）
// rooms を渡したとき（チャットの選択）は、emails は表示中の読み込み済みのメール（初期の状態）で、適用はそのチャットのメール全体（表示範囲の場所 extra。applyChatLabelOp）。
// アカウントはチャットのアカウント（読み込み済みのメールが無くても出す）
export function LabelEditor({ app, emails, rooms, extra = [], onApplied, onCancel, inSheet = false }: {
  app: MailAppHook; emails: Email[]; rooms?: RoomKeyStr[]; extra?: FindBarBoxKey[]; onApplied: () => void; onCancel: () => void; inSheet?: boolean;
}) {
  const { labelsByAccount } = app.state;
  const { applyLabelsToIds, applyChatLabelOp, loadLabels, createLabel } = app.actions;
  const myEmail = app.auth?.session?.user?.email || "";
  const accounts = useMemo(() => [...new Set([...emails.map(e => e.accountId || myEmail), ...(rooms || []).map(roomAccount).filter(Boolean)])], [emails, rooms, myEmail]);
  const hasTarget = emails.length > 0 || (rooms || []).length > 0;
  // 変える予定（ラベル ID → 付けるなら true）。ラベルはアカウントごとなので、アカウントごとに分ける
  const [pendingByAccount, setPendingByAccount] = useState<Record<string, Record<string, boolean | undefined>>>({});

  // 開いたら、ラベルの一覧を読み直す（Gmail で足したラベルも出す）
  useEffect(() => {
    accounts.forEach(a => { if (labelsByAccount[a]?.status !== "loading") void loadLabels(a); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときに一度だけ
  }, []);

  const toggleAccount = (account: string, id: string) => {
    const own = emails.filter(e => (e.accountId || myEmail) === account);
    setPendingByAccount(p => ({ ...p, [account]: { ...(p[account] || {}), [id]: cycleLabelPending(labelState(own, id), p[account]?.[id]) } }));
  };

  // 新しいラベルの名前（アカウントごと）。「適用」で作って付ける（2026-12-20 本人指示で「作成して付ける」ボタンを廃止）
  const [newNames, setNewNames] = useState<Record<string, string>>({});
  const [createErrors, setCreateErrors] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);

  const changed = Object.values(pendingByAccount).some(m => Object.values(m).some(v => v !== undefined))
    || Object.values(newNames).some(n => !!n.trim());
  // 使えない名前の新しいラベルがあれば適用できない（押してからの文は出さない。2026-12-28 本人指示。同じ名前のラベルがあればそれを付ける）
  const invalidNew = Object.values(newNames).some(n => !!n.trim() && !cleanLabelName(n));
  const apply = async () => {
    if (busy || !changed || invalidNew || !hasTarget) return;
    setBusy(true);
    // 先に、名前を打ったアカウントのラベルを作る。1つでも作れなかったら、ほかの付け外しも送らずに画面に残す（理由を入力欄の下に出す。
    // 作れた分は付ける予定に入れて入力を消すので、もう一度「適用」を押しても二重に作らない）
    const created: Record<string, string> = {};
    const errors: Record<string, string | null> = {};
    for (const account of accounts) {
      const name = (newNames[account] || "").trim();
      if (!name) continue;
      const r = await createLabel(account, name);
      if (r.ok) created[account] = r.label.id; else errors[account] = r.message;
    }
    const withCreated = { ...pendingByAccount };
    for (const [account, id] of Object.entries(created)) withCreated[account] = { ...(withCreated[account] || {}), [id]: true };
    if (Object.keys(errors).length > 0) {
      setPendingByAccount(withCreated);
      setNewNames(n => { const next = { ...n }; for (const a of Object.keys(created)) next[a] = ""; return next; });
      setCreateErrors(errors);
      setBusy(false);
      return;
    }
    for (const account of accounts) {
      const ids = emails.filter(e => (e.accountId || myEmail) === account).map(e => e.id);
      const selection: Record<string, boolean> = {};
      for (const [id, v] of Object.entries(withCreated[account] || {})) if (v !== undefined) selection[id] = v;
      if (Object.keys(selection).length === 0) continue;
      if (rooms) applyChatLabelOp(rooms.filter(r => roomAccount(r) === account), { kind: "labels", selection }, extra);
      else applyLabelsToIds(ids, selection, account);
    }
    setBusy(false);
    onApplied();
  };

  return (
    <div className="flex flex-col min-h-0 flex-1">
      {!inSheet && <SheetHeader title="ラベル" onClose={onCancel} />}
      {/* 見た目は作成画面の差出人の選択とそろえる（アカウントごとに線で区切り、行は左に印・右に名前。2026-12-20 本人指示） */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pt-2 pb-4">
        {accounts.map((account, i) => {
          const st = labelsByAccount[account];
          const own = emails.filter(e => (e.accountId || myEmail) === account);
          const list = selectableLabels(st?.labels || []);
          return (
            <div key={account} className={i > 0 ? "border-t border-line mt-2 pt-2" : ""}>
              {accounts.length > 1 && <div className="text-[11px] text-faint break-all mb-1">{account}</div>}
              {st?.status === "loading" && list.length === 0 && <div className="text-[11px] text-faint py-1">{LOADING}</div>}
              {/* ログイン切れは読むだけではログイン画面を出さず、「再試行」を押したときに出す */}
              {(st?.status === "error" || st?.status === "reauth") && <LoadFailed target="ラベル" className="py-1" onRetry={() => { if (st?.status === "reauth") app.actions.requestRelogin(account, "expired"); else void loadLabels(account); }} />}
              <LabelChoiceList labels={list}
                stateOf={(id) => displayedLabelState(labelState(own, id), pendingByAccount[account]?.[id])}
                onToggle={(id) => toggleAccount(account, id)} />
              <NewLabelInput id={`new-label-${account}`} value={newNames[account] || ""} disabled={busy} error={createErrors[account]}
                onChange={(v) => { setNewNames(n => ({ ...n, [account]: v })); setCreateErrors(e => ({ ...e, [account]: null })); }}
                onSubmit={() => { void apply(); }} />
            </div>
          );
        })}
      </div>
      <SheetFooter><Button onClick={() => { void apply(); }} disabled={busy || !changed || invalidNew || !hasTarget}>{busy ? "作成中" : "適用"}</Button></SheetFooter>
    </div>
  );
}
