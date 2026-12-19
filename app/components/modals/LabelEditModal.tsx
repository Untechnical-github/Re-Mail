import { useEffect, useMemo, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";
import type { Email } from "../../types/email";
import { labelState, cycleLabelPending, displayedLabelState, selectableLabels } from "../../lib/gmailLabels";
import { LabelChoiceList, NewLabelInput } from "./shared";
import { Button, SheetFooter, SheetHeader } from "../kit";

// メッセージの Gmail のユーザーのラベルを付け外しする画面（README §14.6 の label_edit）。
// スター・重要マークは 2026-12-20 本人指示でこの画面から外し、アクションバーのボタンにした。
// アクションバーの「ラベル」から開く。選んだメッセージすべてに当て、一部だけ付いているものは「−」で出し、押して揃える
// （一部だけ → 全部 → 無し → 元のまま）。新しいラベルの名前を打っておくと、「適用」でそのラベルを作って付ける。「適用」で Gmail に送る（applyLabelsToIds。画面は先に変え、失敗したら戻す）。
// ユーザーのラベルはアカウントごとなので、選んだメッセージのアカウントごとに分けて出す
export function LabelEditModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { messageCopy, safeBack, exitAfterAction } = app.actions;
  const emails = useMemo(() => modal.targets.map(id => messageCopy(id)).filter((e): e is Email => !!e && !e.id.startsWith("fake-")), [modal.targets, messageCopy]);
  return <LabelEditor app={app} emails={emails} onApplied={exitAfterAction} onCancel={() => safeBack()} />;
}

// ラベルを選ぶ中身（モーダルの枠なし）。トークの選択（LabelEditModal）と、検索結果の選択（SearchModal）で共通に使う。
// emails は対象のメール（アカウント付き）。適用したら onApplied、キャンセルなら onCancel。
// inSheet は SubSheet の中（検索結果の選択）：見出しはシートの側に任せる。どちらも適用は中央（SheetFooter。やめるときは見出しの ←。README §14.1 の見出し・フッターの決まり）
export function LabelEditor({ app, emails, onApplied, onCancel, inSheet = false }: { app: MailAppHook; emails: Email[]; onApplied: () => void; onCancel: () => void; inSheet?: boolean }) {
  const { labelsByAccount } = app.state;
  const { applyLabelsToIds, loadLabels, createLabel } = app.actions;
  const myEmail = app.auth?.session?.user?.email || "";
  const accounts = useMemo(() => [...new Set(emails.map(e => e.accountId || myEmail))], [emails, myEmail]);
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
  const apply = async () => {
    if (busy || !changed || emails.length === 0) return;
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
      if (Object.keys(selection).length > 0) applyLabelsToIds(ids, selection, account);
    }
    setBusy(false);
    onApplied();
  };

  return (
    <div className="flex flex-col min-h-0 flex-1">
      {!inSheet && <SheetHeader title="ラベル" onClose={onCancel} />}
      <p className="text-[11px] text-faint mb-2 px-4">{emails.length}件のメッセージ。Gmail のラベルと同じです（「−」は一部のメッセージにだけ付いています。押すと揃えます）</p>
      {/* 見た目は作成画面の差出人の選択とそろえる（アカウントごとに線で区切り、行は左に印・右に名前。2026-12-20 本人指示） */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pt-2 pb-4">
        {accounts.map((account, i) => {
          const st = labelsByAccount[account];
          const own = emails.filter(e => (e.accountId || myEmail) === account);
          const list = selectableLabels(st?.labels || []);
          return (
            <div key={account} className={i > 0 ? "border-t border-line mt-2 pt-2" : ""}>
              {accounts.length > 1 && <div className="text-[11px] text-faint break-all mb-1">{account}</div>}
              {st?.status === "loading" && list.length === 0 && <div className="text-[11px] text-faint py-1">ラベルを読み込んでいます…</div>}
              {(st?.status === "error" || st?.status === "reauth") && (
                <div className="text-[11px] text-danger-fg py-1">
                  {st.status === "reauth" ? "ログインが切れているため、ラベルを読み込めませんでした。プロフィールのボタンから再ログインしてください。" : "ラベルを読み込めませんでした。"}
                  {st.status === "error" && <button type="button" onClick={() => { void loadLabels(account); }} className="ml-2 font-bold text-primary hover:underline">再読み込み</button>}
                </div>
              )}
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
      <SheetFooter><Button onClick={() => { void apply(); }} disabled={busy || !changed || emails.length === 0}>{busy ? "ラベルを作成中…" : "適用"}</Button></SheetFooter>
    </div>
  );
}
