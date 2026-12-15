import { useEffect, useMemo, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";
import type { Email } from "../../types/email";
import { STARRED_LABEL_ID, IMPORTANT_LABEL_ID, labelState, cycleLabelPending, displayedLabelState, selectableLabels } from "../../lib/gmailLabels";
import { StarIcon, ImportantIcon } from "../ui";
import { TriCheck, LabelChoiceList, NewLabelInput } from "./shared";
import { Button, SheetFooter } from "../kit";

// メッセージのラベル（スター・重要マーク・ユーザーのラベル）を付け外しする画面（README §14.6 の label_edit）。
// アクションバーの「ラベル」から開く。選んだメッセージすべてに当て、一部だけ付いているものは「−」で出し、押して揃える
// （一部だけ → 全部 → 無し → 元のまま）。「適用」で Gmail に送る（applyLabelsToIds。画面は先に変え、失敗したら戻す）。
// ユーザーのラベルはアカウントごとなので、選んだメッセージのアカウントごとに分けて出す
export function LabelEditModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const { messageCopy, safeBack, exitAfterAction } = app.actions;
  const emails = useMemo(() => modal.targets.map(id => messageCopy(id)).filter((e): e is Email => !!e && !e.id.startsWith("fake-")), [modal.targets, messageCopy]);
  return <LabelEditor app={app} emails={emails} onApplied={exitAfterAction} onCancel={() => safeBack()} />;
}

// ラベルを選ぶ中身（モーダルの枠なし）。トークの選択（LabelEditModal）と、検索結果の選択（SearchModal）で共通に使う。
// emails は対象のメール（アカウント付き）。適用したら onApplied、キャンセルなら onCancel。
// inSheet は SubSheet の中（検索結果の選択）：見出しはシートの側に任せ、キャンセルは左下・適用は右下（SheetFooter。README §14.1 の見出し・フッターの決まり）
export function LabelEditor({ app, emails, onApplied, onCancel, inSheet = false }: { app: MailAppHook; emails: Email[]; onApplied: () => void; onCancel: () => void; inSheet?: boolean }) {
  const { labelsByAccount } = app.state;
  const { applyLabelsToIds, loadLabels, createLabel } = app.actions;
  const myEmail = app.auth?.session?.user?.email || "";
  const accounts = useMemo(() => [...new Set(emails.map(e => e.accountId || myEmail))], [emails, myEmail]);
  // 変える予定（ラベル ID → 付けるなら true）。アカウントのラベルはアカウントごとに分ける（スター・重要マークは全部に共通）
  const [pending, setPending] = useState<Record<string, boolean | undefined>>({});
  const [pendingByAccount, setPendingByAccount] = useState<Record<string, Record<string, boolean | undefined>>>({});

  // 開いたら、ラベルの一覧を読み直す（Gmail で足したラベルも出す）
  useEffect(() => {
    accounts.forEach(a => { if (labelsByAccount[a]?.status !== "loading") void loadLabels(a); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときに一度だけ
  }, []);

  const toggleCommon = (id: string) => setPending(p => ({ ...p, [id]: cycleLabelPending(labelState(emails, id), p[id]) }));
  const toggleAccount = (account: string, id: string) => {
    const own = emails.filter(e => (e.accountId || myEmail) === account);
    setPendingByAccount(p => ({ ...p, [account]: { ...(p[account] || {}), [id]: cycleLabelPending(labelState(own, id), p[account]?.[id]) } }));
  };

  const changed = Object.values(pending).some(v => v !== undefined) || Object.values(pendingByAccount).some(m => Object.values(m).some(v => v !== undefined));
  const apply = () => {
    for (const account of accounts) {
      const ids = emails.filter(e => (e.accountId || myEmail) === account).map(e => e.id);
      const selection: Record<string, boolean> = {};
      for (const [id, v] of Object.entries({ ...pending, ...(pendingByAccount[account] || {}) })) if (v !== undefined) selection[id] = v;
      if (Object.keys(selection).length > 0) applyLabelsToIds(ids, selection, account);
    }
    onApplied();
  };

  const commonRow = (id: string, label: string, icon: React.ReactNode) => (
    <button type="button" onClick={() => toggleCommon(id)} className="w-full flex items-center gap-2 px-2 min-h-tap rounded-xl text-left text-sm text-fg-2 hover:bg-hover">
      <TriCheck state={displayedLabelState(labelState(emails, id), pending[id])} />
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className={inSheet ? "flex flex-col min-h-0 flex-1" : "p-4 flex flex-col"} style={inSheet ? undefined : { maxHeight: "80dvh" }}>
      {!inSheet && <h2 className="text-lg font-bold text-fg mb-1">ラベル</h2>}
      <p className={`text-[11px] text-faint mb-3${inSheet ? " px-4" : ""}`}>{emails.length}件のメッセージ。Gmail のラベルと同じです（「−」は一部のメッセージにだけ付いています。押すと揃えます）</p>
      <div className={inSheet ? "flex-1 min-h-0 overflow-y-auto space-y-3 px-4 pb-4" : "flex-1 overflow-y-auto space-y-3"}>
        <div className="space-y-0.5">
          {commonRow(STARRED_LABEL_ID, "スター", <StarIcon className="w-4 h-4 text-pin" />)}
          {commonRow(IMPORTANT_LABEL_ID, "重要マーク", <ImportantIcon className="w-4 h-4 text-pin" />)}
        </div>
        {accounts.map(account => {
          const st = labelsByAccount[account];
          const own = emails.filter(e => (e.accountId || myEmail) === account);
          const list = selectableLabels(st?.labels || []);
          return (
            <div key={account} className="border-t border-line pt-2 space-y-2">
              <div className="text-xs font-bold text-muted">ラベル{accounts.length > 1 && <span className="font-normal text-faint">（{account}）</span>}</div>
              {st?.status === "loading" && list.length === 0 && <div className="text-xs text-faint">ラベルを読み込んでいます…</div>}
              {(st?.status === "error" || st?.status === "reauth") && (
                <div className="text-[11px] text-danger-fg">
                  {st.status === "reauth" ? "ログインが切れているため、ラベルを読み込めませんでした。プロフィールのボタンから再ログインしてください。" : "ラベルを読み込めませんでした。"}
                  {st.status === "error" && <button type="button" onClick={() => { void loadLabels(account); }} className="ml-2 font-bold text-primary hover:underline">再読み込み</button>}
                </div>
              )}
              <LabelChoiceList labels={list}
                stateOf={(id) => displayedLabelState(labelState(own, id), pendingByAccount[account]?.[id])}
                onToggle={(id) => toggleAccount(account, id)} />
              <NewLabelInput onCreate={async (name) => {
                const r = await createLabel(account, name);
                if (!r.ok) return { ok: false, message: r.message };
                // 作ったラベルは、このアカウントの選んだメッセージに付ける予定にする
                setPendingByAccount(p => ({ ...p, [account]: { ...(p[account] || {}), [r.label.id]: true } }));
                return { ok: true };
              }} />
            </div>
          );
        })}
      </div>
      {inSheet ? (
        <SheetFooter onCancel={onCancel}><Button onClick={apply} disabled={!changed || emails.length === 0}>適用</Button></SheetFooter>
      ) : (
        <div className="flex justify-end gap-3 pt-3">
          <button onClick={onCancel} className="px-4 py-2 hover:underline text-fg-3 text-sm">キャンセル</button>
          <button onClick={apply} disabled={!changed || emails.length === 0} className="px-4 py-2 bg-primary text-white rounded text-sm font-bold hover:bg-primary-strong disabled:opacity-40">適用</button>
        </div>
      )}
    </div>
  );
}
