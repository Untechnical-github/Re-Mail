import { useEffect, useRef, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountContactGroups, ContactGroupResult, ContactMembersResult, ContactSearchResult } from "../../hooks/useContactGroups";
import { CONTACT_GROUP_NAME_MAX, CONTACT_SEARCH_QUERY_MAX, memberChanges, personKey, type ContactGroup, type ContactPerson } from "../../lib/contactGroups";
import { isValidRecipientAddress } from "../../lib/composeRecipients";
import { ContactAccessNotice } from "./shared";
import { AddFab } from "./LabelAliasSettings";
import { ACTION_BAR_ICON, EditIcon, TrashIcon } from "../ui";
import { IconAction } from "./FilterTool";
import { DeleteConfirmModal } from "./ConfirmModals";
import { Button, Checkbox, FIELD_INPUT, RowIcon, SettingsGroup, SettingsRow, SheetFooter, SubSheet } from "../kit";

// 設定のアカウントの中の「コンタクトのラベル」（README §13.19。2026-12-21 本人指示）。Google コンタクトのラベル（連絡先グループ）の一覧を出し、
// 右下の＋ボタンで追加、行の右の編集（名前とメンバー）・削除で変える。見た目と部品は Gmail のラベルの画面（LabelAliasSettings.tsx）と同じ。
// Google が正（純正の Google コンタクトで変えたものも開くたびに読み直す）。作成画面・送信先の画面でラベルを選ぶと、その全員が送信先に入る

const personLabel = (p: ContactPerson) => (
  <>{p.name || p.address}{p.name && <span className="block text-[11px] text-faint break-all">{p.address}</span>}</>
);

export function ContactGroupSettings({ app, account }: { app: MailAppHook; account: string }) {
  const byAccount = app.state.contactGroupsByAccount as Record<string, AccountContactGroups>;
  const me = app.auth?.session?.user?.email || "";
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ContactGroup | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ContactGroup | null>(null);
  // 開いたら一覧を読み直す（純正の Google コンタクトで足したラベルも出す）
  useEffect(() => {
    void app.actions.loadContactGroups(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントが変わったときだけ読む
  }, [account]);
  const deleteNow = async (g: ContactGroup) => {
    const r: ContactGroupResult = await app.actions.deleteContactGroup(account, g.id);
    if (r.ok) app.actions.showInfoToast(`ラベル「${g.name}」を削除しました`);
    else app.actions.showErrorToast(r.message);
  };
  const st = byAccount[account];
  const usable = st?.status !== "scope" && st?.status !== "apiDisabled";
  const groups = st?.groups || [];
  return (
    <>
      <ContactAccessNotice account={account} status={st?.status} sessionEmail={me} onRetry={() => { void app.actions.loadContactGroups(account); }} />
      <SettingsGroup>
        {groups.length === 0
          ? <div className="px-4 py-3 text-sm text-faint">{!st || st.status === "loading" ? "読み込み中…" : "ラベルはまだありません"}</div>
          : groups.map(g => (
            <SettingsRow key={g.id} icon={<RowIcon name="user" color="blue" />} title={<span className="break-all">{g.name}</span>} desc={`${g.memberCount}人`} chevron={false}
              right={usable ? <span className="flex flex-shrink-0">
                <IconAction label="編集" onClick={() => setEditing(g)}><EditIcon className={ACTION_BAR_ICON} /></IconAction>
                <IconAction label="削除" danger onClick={() => setDeleteTarget(g)}><TrashIcon className={ACTION_BAR_ICON} /></IconAction>
              </span> : undefined} />
          ))}
      </SettingsGroup>
      <div className="text-[11px] text-faint px-4 pb-2">Google コンタクトのラベルです。チャットの作成・送信先の画面でラベルを選ぶと、そのラベルの全員（メールアドレスのある人）が送信先に入ります</div>
      {usable && <AddFab label="コンタクトのラベルを追加" onClick={() => setAdding(true)} />}
      {adding && <ContactGroupAddModal app={app} account={account} onClose={() => setAdding(false)} />}
      {editing && <ContactGroupEditModal app={app} account={account} group={editing} onClose={() => setEditing(null)} />}
      <DeleteConfirmModal closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? `「${deleteTarget.name}」のラベルを Google コンタクトから削除しますか？（連絡先は消えず、このラベルが外れます）` : ""}
        onDelete={() => { if (deleteTarget) void deleteNow(deleteTarget); }} />
    </>
  );
}

function ContactGroupAddModal({ app, account, onClose }: { app: MailAppHook; account: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    // 作るのは送り直さない（作れたか分からなければ一覧を読み直す）
    const r: ContactGroupResult = await app.actions.createContactGroup(account, name);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    onClose();
  };
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="コンタクトのラベルを追加" z="z-[65]"
      footer={<SheetFooter><Button onClick={() => void submit()} disabled={busy || !name.trim()}>{busy ? "追加中…" : "追加"}</Button></SheetFooter>}>
      <div className="px-4 py-3">
        <div className="text-xs font-bold text-fg-3 mb-1">ラベルの名前</div>
        <input value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={CONTACT_GROUP_NAME_MAX} placeholder="新しいラベルの名前" disabled={busy}
          aria-label="新しいラベルの名前"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          className={FIELD_INPUT} />
        <div className="text-[11px] text-faint mt-1">メンバーは、追加したあとに行の編集ボタンから足せます</div>
        {error && <div className="text-[11px] text-danger-fg mt-1 break-all">{error}</div>}
      </div>
    </SubSheet>
  );
}

// 編集：名前の変更（contactGroups.update）と、メンバーの付け外し（members:modify）。メンバーは外すとチェックが外れ、
// 候補は検索語が空でも出す（最近変えた連絡先）。検索語を入れると Google コンタクトを探し、連絡先にないメールアドレスを入れると
// 「このアドレスを追加」の行を出す（保存のとき、名前なしの連絡先をアドレスだけで作ってからラベルに足す。README §13.19）
function ContactGroupEditModal({ app, account, group, onClose }: { app: MailAppHook; account: string; group: ContactGroup; onClose: () => void }) {
  const [name, setName] = useState(group.name);
  const [members, setMembers] = useState<ContactPerson[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [added, setAdded] = useState<ContactPerson[]>([]);
  const [term, setTerm] = useState("");
  const [candidates, setCandidates] = useState<ContactPerson[]>([]);
  const [results, setResults] = useState<ContactPerson[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const warmedRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r: ContactMembersResult = await app.actions.loadContactMembers(account, group.id, true);
      if (cancelled) return;
      if (r.ok) { setMembers(r.members); setKeep(new Set(r.members.map(m => m.resourceName))); } else setLoadError(r.message);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときだけ読む
  }, [account, group.id]);
  // 候補（検索語が空のときの一覧）は開いたときに読む。読めなくても検索とアドレスの入力は使える
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r: ContactSearchResult = await app.actions.loadContactCandidates(account);
      if (cancelled) return;
      if (r.ok) setCandidates(r.people); else setSearchError(r.message);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときだけ読む
  }, [account]);
  // 検索は打ち終えてから（300ms）。最初の検索の前に一度だけ準備（People API の warmup）を送る
  useEffect(() => {
    const q = term.trim();
    if (!q) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const r: ContactSearchResult = await app.actions.searchContacts(account, q);
      if (cancelled) return;
      if (r.ok) { setResults(r.people); setSearchError(null); } else setSearchError(r.message);
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 検索語が変わったときだけ
  }, [term, account]);
  const warmUp = () => {
    if (warmedRef.current) return;
    warmedRef.current = true;
    void app.actions.searchContacts(account, "");
  };
  const nameChanged = name.trim() !== group.name && !!name.trim();
  const changes = members ? memberChanges(members, keep, added) : { add: [], addAddresses: [], remove: [] };
  const dirty = nameChanged || changes.add.length + changes.remove.length + changes.addAddresses.length > 0;
  const isMember = (p: ContactPerson) => keep.has(p.resourceName) || added.some(a => personKey(a) === personKey(p));
  const toggle = (p: ContactPerson, on: boolean) => {
    if (p.resourceName && members?.some(m => m.resourceName === p.resourceName)) {
      setKeep(prev => { const next = new Set(prev); if (on) next.add(p.resourceName); else next.delete(p.resourceName); return next; });
    } else {
      setAdded(prev => on ? (prev.some(a => personKey(a) === personKey(p)) ? prev : [...prev, p]) : prev.filter(a => personKey(a) !== personKey(p)));
    }
  };
  const submit = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    setError(null);
    // 名前を先に変え、失敗したらメンバーは変えない（どこまで変わったかを分かりやすくする）
    if (nameChanged) {
      const r: ContactGroupResult = await app.actions.renameContactGroup(account, group.id, name);
      if (!r.ok) { setBusy(false); setError(r.message); return; }
    }
    if (changes.add.length + changes.remove.length + changes.addAddresses.length > 0) {
      const r = await app.actions.modifyContactMembers(account, group.id, changes.add, changes.remove, changes.addAddresses);
      if (!r.ok) { setBusy(false); setError(nameChanged ? `名前は変わりましたが、${r.message}` : r.message); return; }
      if (r.skipped) app.actions.showErrorToast(`${r.skipped}人は付け外しできませんでした（連絡先が見つからない・ほかにラベルが無いなど）。純正の Google コンタクトで確かめてください。`);
    }
    setBusy(false);
    app.actions.showInfoToast("ラベルを変更しました");
    onClose();
  };
  const memberRows = [...(members || []), ...added];
  const typed = term.trim();
  const inMembers = (p: ContactPerson) => memberRows.some(m => personKey(m) === personKey(p) || m.address.toLowerCase() === p.address.toLowerCase());
  const shownResults = (typed ? results : candidates).filter(p => !inMembers(p));
  // 連絡先にないアドレス：入れたアドレスが形として正しく、メンバーにも候補にもいないときだけ「追加」の行を出す
  const newAddress = isValidRecipientAddress(typed) && !inMembers({ resourceName: "", address: typed }) && !shownResults.some(p => p.address.toLowerCase() === typed.toLowerCase())
    ? { resourceName: "", address: typed } : null;
  return (
    <SubSheet open onClose={onClose} closeSelfOnly label="コンタクトのラベルを編集" z="z-[65]"
      footer={<SheetFooter><Button onClick={() => void submit()} disabled={busy || !dirty || !name.trim()}>{busy ? "保存中…" : "保存"}</Button></SheetFooter>}>
      <div className="px-4 py-3 space-y-4">
        <div>
          <div className="text-xs font-bold text-fg-3 mb-1">ラベルの名前</div>
          <input value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={CONTACT_GROUP_NAME_MAX} disabled={busy}
            aria-label="ラベルの名前" className={FIELD_INPUT} />
        </div>
        <div>
          <div className="text-xs font-bold text-fg-3 mb-1">メンバー</div>
          {loadError ? <div className="text-[11px] text-danger-fg break-all">{loadError}</div>
            : !members ? <div className="text-[11px] text-faint py-1">読み込み中…</div>
            : <>
              <input value={term} onChange={(e) => setTerm(e.target.value)} onFocus={warmUp} maxLength={CONTACT_SEARCH_QUERY_MAX} disabled={busy}
                placeholder="名前・メールアドレスで検索（メールアドレスをそのまま入れて追加もできます）" aria-label="連絡先を検索" className={FIELD_INPUT} />
              {searchError && <div className="text-[11px] text-danger-fg mt-1 break-all">{searchError}</div>}
              {memberRows.length === 0 ? <div className="text-[11px] text-faint py-1">メンバーはいません（メールアドレスのある人だけを出します）</div>
                : <div className="flex flex-col mt-1">
                  {memberRows.map(p => <Checkbox key={personKey(p)} checked={isMember(p)} disabled={busy} onChange={(on) => toggle(p, on)} label={personLabel(p)} />)}
                </div>}
              <div className="text-xs font-bold text-fg-3 mt-3">候補</div>
              <div className="flex flex-col mt-1 border-t border-line pt-1">
                {newAddress && <Checkbox key={personKey(newAddress)} checked={isMember(newAddress)} disabled={busy} onChange={(on) => toggle(newAddress, on)}
                  label={<>{newAddress.address}<span className="block text-[11px] text-faint">連絡先にないアドレスを追加（保存すると Google コンタクトに作られます）</span></>} />}
                {shownResults.map(p => <Checkbox key={p.resourceName} checked={false} disabled={busy} onChange={(on) => toggle(p, on)} label={personLabel(p)} />)}
                {!newAddress && shownResults.length === 0 && <div className="text-[11px] text-faint py-1">{typed && !searchError ? "見つかりませんでした（メールアドレスを最後まで入れると、そのまま追加できます）" : "候補はありません"}</div>}
              </div>
              <div className="text-[11px] text-faint mt-1">連絡先にないメールアドレスは、保存すると名前なしの連絡先として Google コンタクトに作られ、ラベルに入ります</div>
            </>}
        </div>
        {error && <div className="text-[11px] text-danger-fg break-all">{error}</div>}
      </div>
    </SubSheet>
  );
}
