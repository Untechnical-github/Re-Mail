import { useContext, useEffect, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountLabels, LabelCreateResult, LabelUpdateResult } from "../../hooks/useGmailLabels";
import { selectableLabels, labelAddBlocked, labelRenamePlan, LABEL_NAME_MAX, type GmailLabel } from "../../lib/gmailLabels";
import type { SenderChoice } from "../../lib/ownAddresses";
import { checkAliasTag, PlusAliasRow, SendAsLoadNotice } from "./shared";
import { ACTION_BAR_ICON, RenameIcon, TrashIcon } from "../ui";
import { IconAction } from "./FilterTool";
import { DeleteConfirmModal } from "./ConfirmModals";
import { LOADING } from "../../lib/loadRetry";
import { Button, FIELD_LABEL, InputField, LoadFailed, RowIcon, SettingsGroup, SettingsRow, SheetFooter, SheetNavContext, SubSheet } from "../kit";

// 設定の「ラベル」「エイリアス」の画面（2026-12-20 本人指示。アカウントごとの設定画面の中に置き、そのアカウントの分だけを出して追加もそのアカウントへ）。一覧を出し、右下の＋ボタン（種類のタブ・フィルターと同じ位置・大きさ）で
// 追加のモーダルを開く。ラベルは Gmail の labels.create（useGmailLabels の createLabel）、エイリアスは作成の差出人の「エイリアスを指定」と
// 同じ主アドレスのプラスエイリアスの登録（registerPlusAlias）。ラベルは行の右に編集（名前の変更＝labels.patch。子ラベルも付け替える）・
// 削除（labels.delete）のボタンを置く（フィルターの一覧と同じボタン）。ID で持つので、付いているメール・ラベルのタブは名前だけ変わる

// 右下の＋ボタン（TabSettings.tsx の種類のタブの＋ボタンと同じ見た目）
export function AddFab({ label, onClick }: { label: string; onClick: () => void }) {
  const floatBars = useContext(SheetNavContext)?.floatBars;
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label}
      className={floatBars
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
    if (!r.ok) app.actions.showErrorToast(r.message, () => { void deleteNow(account, label); });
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
      {/* ログイン切れは読むだけではログイン画面を出さず、「再試行」を押したときに出す */}
      <SettingsGroup
        footer={st?.status === "reauth" || st?.status === "error" ? <LoadFailed target="ラベル" onRetry={() => { if (st?.status === "reauth") app.actions.requestRelogin(account, "expired"); else void app.actions.loadLabels(account); }} /> : undefined}>
        {labels.length === 0
          ? <div className="px-4 py-3 text-sm text-faint">{!st || st.status === "loading" ? LOADING : st.status === "ok" ? "ラベルはありません" : null}</div>
          : labels.map(l => (
            <SettingsRow key={l.id} icon={<RowIcon name="bookmark" color="orange" />} title={<span className="break-all">{l.name}</span>} chevron={false}
              right={<span className="flex flex-shrink-0">
                <IconAction label="名前を変更" onClick={() => setEditing({ account, label: l })}><RenameIcon className={ACTION_BAR_ICON} /></IconAction>
                <IconAction label="削除" onClick={() => setDeleteTarget({ account, label: l })}><TrashIcon className={ACTION_BAR_ICON} /></IconAction>
              </span>} />
          ))}
      </SettingsGroup>
      <AddFab label="ラベルを追加" onClick={() => setAdding(true)} />
      {adding && <LabelAddModal app={app} account={account} onClose={() => setAdding(false)} />}
      {editing && <LabelRenameModal app={app} account={editing.account} label={editing.label} onClose={() => setEditing(null)} />}
      <DeleteConfirmModal title="ラベルを削除" closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? "このラベルを削除します。" : ""}
        onDelete={() => { if (deleteTarget) void deleteNow(deleteTarget.account, deleteTarget.label); }} />
    </>
  );
}

function LabelAddModal({ app, account, onClose }: { app: MailAppHook; account: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 使えない名前・同じ名前のラベルがあるときは追加できない（押してからの文は出さない。2026-12-28 本人指示）
  const blocked = labelAddBlocked((app.state.labelsByAccount as Record<string, AccountLabels>)[account]?.labels || [], name);
  const submit = async () => {
    if (busy || blocked || !account) return;
    setBusy(true);
    setError(null);
    // 作るのは送り直さない（createLabel の中で、作れたか分からなければ一覧を読み直して確かめる）
    const r: LabelCreateResult = await app.actions.createLabel(account, name);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    onClose();
  };
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="ラベルを追加" z="z-[65]"
      footer={<SheetFooter><Button onClick={() => void submit()} disabled={busy || blocked}>{busy ? "追加中" : "追加"}</Button></SheetFooter>}>
      <div className="px-4 py-3">
        <InputField label="ラベルの名前" inputLabel="新しいラベルの名前" value={name} onChange={(v) => { setName(v); setError(null); }} maxLength={LABEL_NAME_MAX}
          placeholder="新しいラベルの名前" disabled={busy} onEnter={() => void submit()} error={error} />
      </div>
    </SubSheet>
  );
}

// 名前の変更：Gmail のラベルの名前を変える（付いているメールもその名前になる）。入れ子の子ラベルも新しい名前の下に付け替える
function LabelRenameModal({ app, account, label, onClose }: { app: MailAppHook; account: string; label: GmailLabel; onClose: () => void }) {
  const [name, setName] = useState(label.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 変わっていない・使えない・ほかと重なる・中のラベルの名前が上限を超える名前は変更できない（押してからの文は出さない。2026-12-28 本人指示）
  const blocked = !labelRenamePlan((app.state.labelsByAccount as Record<string, AccountLabels>)[account]?.labels || [], label.id, name).ok;
  const submit = async () => {
    if (busy || blocked) return;
    setBusy(true);
    setError(null);
    const r: LabelUpdateResult = await app.actions.renameLabel(account, label.id, name);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    onClose();
  };
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="Gmailのラベルを編集" z="z-[65]"
      footer={<SheetFooter><Button onClick={() => void submit()} disabled={busy || blocked}>{busy ? "変更中" : "変更"}</Button></SheetFooter>}>
      <div className="px-4 py-3">
        <InputField label="ラベルの名前" inputLabel="Gmailのラベルの名前" value={name} onChange={(v) => { setName(v); setError(null); }} maxLength={LABEL_NAME_MAX}
          disabled={busy} onEnter={() => void submit()} error={error} />
      </div>
    </SubSheet>
  );
}

export function AliasSettings({ app, account }: { app: MailAppHook; account: string }) {
  const [adding, setAdding] = useState(false);
  // sendAs（Gmail の差出人）がまだ読めていないアカウントの分を読みにいく（差出人の設定と同じ）
  useEffect(() => {
    app.actions.ensureSendAs(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントが変わったときだけ読みにいく
  }, [account]);
  const choices = app.state.allSenderChoiceList as SenderChoice[];
  const aliases = choices.filter(c => c.account === account && !c.isPrimary);
  return (
    <>
      <SendAsLoadNotice status={app.state.sendAsStatus} onRetry={app.actions.ensureSendAs} />
      <SettingsGroup>
        {aliases.length === 0
          ? <div className="px-4 py-3 text-sm text-faint">エイリアスはありません</div>
          : aliases.map(c => (
            <SettingsRow key={c.address} icon={<RowIcon name="at" color="teal" />} title={<span className="break-all">{c.address}</span>} chevron={false} />
          ))}
      </SettingsGroup>
      <AddFab label="エイリアスを追加" onClick={() => setAdding(true)} />
      {adding && <AliasAddModal app={app} account={account} onClose={() => setAdding(false)} />}
    </>
  );
}

function AliasAddModal({ app, account, onClose }: { app: MailAppHook; account: string; onClose: () => void }) {
  const [tag, setTag] = useState("");
  const loading = (app.state.sendAsStatus.loading as string[]).includes(account);
  const check = checkAliasTag(account, tag);
  // 形が違う・もうある・自分のアドレスに足せない（自動で見分けるアドレスの上限）ときは追加できない（押してからの文は出さない。2026-12-28 本人指示）
  const address = check?.ok ? check.address : null;
  const addable = !!address
    && !(app.state.allSenderChoiceList as SenderChoice[]).some(c => c.address.toLowerCase() === address.toLowerCase())
    && app.actions.canRegisterPlusAlias(account, address);
  const submit = () => {
    if (!address || !addable || !app.actions.registerPlusAlias(account, address)) return;
    onClose();
  };
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="エイリアスを追加" z="z-[65]"
      footer={<SheetFooter><Button onClick={submit} disabled={loading || !addable}>追加</Button></SheetFooter>}>
      <div className="px-4 py-3">
        <div className={FIELD_LABEL}>エイリアス</div>
        <PlusAliasRow account={account} tag={tag} onTag={setTag} active={!!tag} disabled={loading} noRadio />
      </div>
    </SubSheet>
  );
}
