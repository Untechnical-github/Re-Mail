import { useContext, useEffect, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountLabels, LabelCreateResult, LabelUpdateResult } from "../../hooks/useGmailLabels";
import { selectableLabels, LABEL_NAME_MAX, type GmailLabel } from "../../lib/gmailLabels";
import type { SenderChoice } from "../../lib/ownAddresses";
import type { SendAsInfo } from "../../lib/replyCompose";
import { checkAliasTag, PlusAliasRow, SendAsLoadNotice } from "./shared";
import { ACTION_BAR_ICON, EditIcon, TrashIcon } from "../ui";
import { IconAction } from "./FilterTool";
import { DeleteConfirmModal } from "./ConfirmModals";
import { Button, FIELD_INPUT, RowIcon, SettingsGroup, SettingsRow, SheetFooter, SheetNavContext, SubSheet } from "../kit";

// 設定の「ラベル」「エイリアス」の画面（2026-12-20 本人指示。アカウントごとの設定画面の中に置き、そのアカウントの分だけを出して追加もそのアカウントへ）。一覧を出し、右下の＋ボタン（種類のタブ・フィルターと同じ位置・大きさ）で
// 追加のモーダルを開く。ラベルは Gmail の labels.create（useGmailLabels の createLabel）、エイリアスは作成の差出人の「エイリアスを指定」と
// 同じ主アドレスのプラスエイリアスの登録（registerPlusAlias）。ラベルは行の右に編集（名前の変更＝labels.patch。子ラベルも付け替える）・
// 削除（labels.delete）のボタンを置く（フィルターの一覧と同じボタン）。ID で持つので、付いているメール・ラベルのタブは名前だけ変わる

// 右下の＋ボタン（TabSettings.tsx の種類のタブの＋ボタンと同じ見た目）
export function AddFab({ label, onClick }: { label: string; onClick: () => void }) {
  const documentScroll = useContext(SheetNavContext)?.documentScroll;
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label}
      className={documentScroll
        ? "fixed right-4 rm-fab-bottom rm-fab-btn z-40 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center active:scale-95"
        : "absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center transition active:scale-95"}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
    </button>
  );
}

export function LabelSettings({ app, account }: { app: MailAppHook; account: string }) {
  const labelsByAccount = app.state.labelsByAccount as Record<string, AccountLabels>;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ account: string; label: GmailLabel } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ account: string; label: GmailLabel } | null>(null);
  const deleteNow = async (account: string, label: GmailLabel) => {
    const r: LabelUpdateResult = await app.actions.deleteLabel(account, label.id);
    if (r.ok) app.actions.showInfoToast(`ラベル「${label.name}」を削除しました`);
    else app.actions.showErrorToast(r.message);
  };
  // 開いたら一覧を読み直す（純正 Gmail で足したラベルも出す。ラベルを選ぶ画面と同じ）
  useEffect(() => {
    if (labelsByAccount[account]?.status !== "loading") void app.actions.loadLabels(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントが変わったときだけ読む
  }, [account]);
  const st = labelsByAccount[account];
  const labels = selectableLabels(st?.labels || []);
  return (
    <>
      <SettingsGroup
        footer={st?.status === "reauth" ? "ログインが切れているため読めません。プロフィールのボタンから再ログインしてください"
          : st?.status === "error" ? "ラベルを読み込めませんでした。開き直すともう一度読みます" : undefined}>
        {labels.length === 0
          ? <div className="px-4 py-3 text-sm text-faint">{!st || st.status === "loading" ? "読み込み中…" : "ラベルはまだありません"}</div>
          : labels.map(l => (
            <SettingsRow key={l.id} icon={<RowIcon name="tag" color="orange" />} title={<span className="break-all">{l.name}</span>} chevron={false}
              right={<span className="flex flex-shrink-0">
                <IconAction label="名前を変更" onClick={() => setEditing({ account, label: l })}><EditIcon className={ACTION_BAR_ICON} /></IconAction>
                <IconAction label="削除" danger onClick={() => setDeleteTarget({ account, label: l })}><TrashIcon className={ACTION_BAR_ICON} /></IconAction>
              </span>} />
          ))}
      </SettingsGroup>
      <AddFab label="ラベルを追加" onClick={() => setAdding(true)} />
      {adding && <LabelAddModal app={app} account={account} onClose={() => setAdding(false)} />}
      {editing && <LabelRenameModal app={app} account={editing.account} label={editing.label} onClose={() => setEditing(null)} />}
      <DeleteConfirmModal closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? `「${deleteTarget.label.name}」のラベルを Gmail から削除しますか？（メールは消えず、このラベルが外れます）` : ""}
        onDelete={() => { if (deleteTarget) void deleteNow(deleteTarget.account, deleteTarget.label); }} />
    </>
  );
}

function LabelAddModal({ app, account, onClose }: { app: MailAppHook; account: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (busy || !name.trim() || !account) return;
    setBusy(true);
    setError(null);
    // 作るのは送り直さない（createLabel の中で、作れたか分からなければ一覧を読み直して確かめる）
    const r: LabelCreateResult = await app.actions.createLabel(account, name);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    app.actions.showInfoToast(`ラベル「${r.label.name}」を追加しました`);
    onClose();
  };
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="ラベルを追加" z="z-[65]"
      footer={<SheetFooter><Button onClick={() => void submit()} disabled={busy || !name.trim()}>{busy ? "追加中…" : "追加"}</Button></SheetFooter>}>
      <div className="px-4 py-3">
        <div className="text-xs font-bold text-fg-3 mb-1">ラベルの名前</div>
        <input value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={LABEL_NAME_MAX} placeholder="新しいラベルの名前" disabled={busy}
          aria-label="新しいラベルの名前"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          className={FIELD_INPUT} />
        <div className="text-[11px] text-faint mt-1">「/」で区切ると、純正 Gmail と同じく入れ子のラベルになります</div>
        {error && <div className="text-[11px] text-danger-fg mt-1 break-all">{error}</div>}
      </div>
    </SubSheet>
  );
}

// 名前の変更：Gmail のラベルの名前を変える（付いているメールもその名前になる）。入れ子の子ラベルも新しい名前の下に付け替える
function LabelRenameModal({ app, account, label, onClose }: { app: MailAppHook; account: string; label: GmailLabel; onClose: () => void }) {
  const [name, setName] = useState(label.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasChildren = selectableLabels((app.state.labelsByAccount as Record<string, AccountLabels>)[account]?.labels || []).some(l => l.name.startsWith(`${label.name}/`));
  const submit = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    const r: LabelUpdateResult = await app.actions.renameLabel(account, label.id, name);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    app.actions.showInfoToast("Gmailのラベルを編集しました");
    onClose();
  };
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="Gmailのラベルを編集" z="z-[65]"
      footer={<SheetFooter><Button onClick={() => void submit()} disabled={busy || !name.trim()}>{busy ? "変更中…" : "変更"}</Button></SheetFooter>}>
      <div className="px-4 py-3">
        <div className="text-xs font-bold text-fg-3 mb-1">ラベルの名前</div>
        <input value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={LABEL_NAME_MAX} disabled={busy}
          aria-label="Gmailのラベルの名前"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          className={FIELD_INPUT} />
        <div className="text-[11px] text-faint mt-1">Gmail のラベルの名前が変わり、このラベルが付いたメールもこの名前で表示されます{hasChildren ? "。中に入っているラベルも新しい名前の下に移ります" : ""}</div>
        {error && <div className="text-[11px] text-danger-fg mt-1 break-all">{error}</div>}
      </div>
    </SubSheet>
  );
}

export function AliasSettings({ app, account }: { app: MailAppHook; account: string }) {
  const [adding, setAdding] = useState(false);
  // sendAs（Gmail の送信元）がまだ読めていないアカウントの分を読みにいく（送信元の設定と同じ）
  useEffect(() => {
    app.actions.ensureSendAs(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントが変わったときだけ読みにいく
  }, [account]);
  const choices = app.state.allSenderChoiceList as SenderChoice[];
  const sendAsByAccount = app.state.sendAsByAccount as Record<string, SendAsInfo[] | undefined>;
  const aliases = choices.filter(c => c.account === account && !c.isPrimary);
  const inGmail = new Set((sendAsByAccount[account] || []).map(s => s.sendAsEmail.toLowerCase()));
  return (
    <>
      <SendAsLoadNotice status={app.state.sendAsStatus} onRetry={app.actions.ensureSendAs} />
      <SettingsGroup>
        {aliases.length === 0
          ? <div className="px-4 py-3 text-sm text-faint">エイリアスはまだありません</div>
          : aliases.map(c => (
            <SettingsRow key={c.address} icon={<RowIcon name="at" color="teal" />} title={<span className="break-all">{c.address}</span>}
              desc={inGmail.has(c.address.toLowerCase()) ? "Gmail の送信元" : "主アドレスのプラスエイリアス"} chevron={false} />
          ))}
      </SettingsGroup>
      <div className="text-[11px] text-faint px-4 pb-2">＋ボタンで追加できるのは、主アドレスの @ の前に「+タグ」を付けたアドレスです。それ以外のアドレスは純正 Gmail の「名前（送信元）」で追加してください</div>
      <AddFab label="エイリアスを追加" onClick={() => setAdding(true)} />
      {adding && <AliasAddModal app={app} account={account} onClose={() => setAdding(false)} />}
    </>
  );
}

function AliasAddModal({ app, account, onClose }: { app: MailAppHook; account: string; onClose: () => void }) {
  const [tag, setTag] = useState("");
  const [error, setError] = useState<string | null>(null);
  const loading = (app.state.sendAsStatus.loading as string[]).includes(account);
  const submit = () => {
    const r = checkAliasTag(account, tag);
    if (!r) return;
    if (!r.ok) { setError(r.reason); return; }
    const exists = (app.state.allSenderChoiceList as SenderChoice[]).some(c => c.address.toLowerCase() === r.address.toLowerCase());
    if (exists) { setError("このアドレスはすでにあります"); return; }
    // 足せなければ registerPlusAlias がエラーを出す（上限など）
    if (!app.actions.registerPlusAlias(account, r.address)) return;
    app.actions.showInfoToast(`エイリアス ${r.address} を追加しました`);
    onClose();
  };
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="エイリアスを追加" z="z-[65]"
      footer={<SheetFooter><Button onClick={submit} disabled={loading || !tag}>追加</Button></SheetFooter>}>
      <div className="px-4 py-3">
        <div className="text-xs font-bold text-fg-3 mb-1">エイリアス</div>
        <PlusAliasRow account={account} tag={tag} onTag={(t) => { setTag(t); setError(null); }} active={!!tag} disabled={loading} error={error} noRadio />
        <div className="text-[11px] text-faint mt-1">追加したアドレスは、作成・送信元の切り替えの差出人に出て、このアドレス宛てのメールもそのチャットに入ります</div>
      </div>
    </SubSheet>
  );
}
