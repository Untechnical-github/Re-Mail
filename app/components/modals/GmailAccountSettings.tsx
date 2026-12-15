// 設定画面のアカウントのタブに出す Gmail の設定（README §14.6）。値は Gmail が正で、開いたときに読み、保存で Gmail に書く。
// 送信元の名前と署名（sendAs ごと）・自動返信・言語。ブロック（Gmail のフィルター。gmailSettings.ts）は、アカウントの画面の「ブロックリスト」の行から入る設定の中の1画面（BlockListPage）
import { useEffect, useState } from "react";
import { Button, Checkbox, DatePicker, RowIcon, Select, SettingsGroup, SettingsRow, SheetPage, ToggleRow } from "../kit";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { GmailSettingsLoad, GmailSettingsSaveResult } from "../../hooks/useGmailSettings";
import type { SendAsInfo } from "../../lib/replyCompose";
import type { AccountFilters } from "../../lib/gmailFilters";
import { BlockOptions, DEFAULT_BLOCK_CHOICE, type BlockChoice } from "./shared";
import {
  type VacationSettings, GMAIL_LANGUAGES, SIGNATURE_MAX, DISPLAY_NAME_MAX, VACATION_SUBJECT_MAX, VACATION_BODY_MAX, MAX_BLOCK_INPUT,
  signatureToText, textToSignatureHtml, signatureHasFormatting, blockedList, blockFilterFor, blockApplyAction, cleanBlockAddress, BLOCK_DESTINATION_LABELS,
  dateInputToStart, dateInputToEnd, startToDateInput, endToDateInput,
} from "../../lib/gmailSettings";

const pad = "px-4 py-3";
const input = "w-full min-w-0 min-h-tap bg-sunken text-sm text-fg px-4 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary";

function LoadNote({ status }: { status: GmailSettingsLoad<unknown>["status"] | AccountFilters["status"] | undefined }) {
  if (status === "loading" || status === undefined) return <div className="text-xs text-faint">読み込み中…</div>;
  if (status === "scope") return <div className="text-xs text-pin">Gmail の設定を読む権限がありません。このアカウントで再ログインしてください</div>;
  if (status === "reauth") return <div className="text-xs text-pin">ログインが切れています。このアカウントで再ログインしてください</div>;
  return <div className="text-xs text-danger-fg">読み込めませんでした。設定を開き直してください</div>;
}

// 送信元ごとの名前と署名（署名は作成画面で差出人に合わせて入る署名と同じもの）
function SendAsRow({ app, account, s }: { app: MailAppHook; account: string; s: SendAsInfo }) {
  const origText = signatureToText(s.signature);
  const [name, setName] = useState(s.displayName || "");
  const [sig, setSig] = useState(origText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameChanged = name.trim() !== (s.displayName || "");
  const sigChanged = sig !== origText;
  const save = async () => {
    const patch: { displayName?: string; signature?: string } = {};
    if (nameChanged) patch.displayName = name.trim();
    if (sigChanged) patch.signature = textToSignatureHtml(sig);
    setBusy(true);
    const r: GmailSettingsSaveResult = await app.actions.saveSendAs(account, s.sendAsEmail, patch);
    setBusy(false);
    if (r.ok) { setError(null); app.actions.showInfoToast("保存しました"); }
    else { setError(r.message); app.actions.showErrorToast(r.message); }
  };
  return (
    <div className={pad}>
      <div className="text-xs font-bold text-fg-3 mb-1.5 break-all">{s.sendAsEmail}</div>
      <input value={name} maxLength={DISPLAY_NAME_MAX} onChange={e => setName(e.target.value)} placeholder="名前" className={`${input} mb-2`} />
      <textarea value={sig} maxLength={SIGNATURE_MAX} rows={3} onChange={e => setSig(e.target.value)} placeholder="署名" className={`${input} resize-y`} />
      {sigChanged && signatureHasFormatting(s.signature) && <div className="text-xs text-pin mt-1">保存すると署名のリンク・画像・書式が外れます</div>}
      {error && <div className="text-xs text-danger-fg mt-1">{error}</div>}
      <div className="flex justify-end mt-2">
        <Button disabled={busy || (!nameChanged && !sigChanged)} onClick={() => { void save(); }}>保存</Button>
      </div>
    </div>
  );
}

function VacationForm({ app, account, initial }: { app: MailAppHook; account: string; initial: VacationSettings }) {
  const [v, setV] = useState(initial);
  const [start, setStart] = useState(startToDateInput(initial.startTime));
  const [end, setEnd] = useState(endToDateInput(initial.endTime));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const settings: VacationSettings = { ...v, startTime: start ? dateInputToStart(start) : null, endTime: end ? dateInputToEnd(end) : null };
    setBusy(true);
    const r = await app.actions.saveVacation(account, settings, initial.bodyText);
    setBusy(false);
    if (r.ok) { setError(null); app.actions.showInfoToast("保存しました"); }
    else { setError(r.message); app.actions.showErrorToast(r.message); }
  };
  return (
    <>
      <ToggleRow title="自動返信をオンにする" checked={v.enableAutoReply} onChange={on => setV({ ...v, enableAutoReply: on })} />
      <div className={pad}>
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 items-center mb-3 text-xs text-muted">
          <span>開始</span>
          <DatePicker label="開始日" value={start} onChange={setStart} />
          <span>終了</span>
          <DatePicker label="終了日" value={end} onChange={setEnd} />
        </div>
        <input value={v.responseSubject} maxLength={VACATION_SUBJECT_MAX} onChange={e => setV({ ...v, responseSubject: e.target.value })} placeholder="件名" className={`${input} mb-2`} />
        <textarea value={v.bodyText} maxLength={VACATION_BODY_MAX} rows={4} onChange={e => setV({ ...v, bodyText: e.target.value })} placeholder="本文" className={`${input} resize-y mb-2`} />
        <Checkbox label="連絡先にだけ返信する" checked={v.restrictToContacts} onChange={on => setV({ ...v, restrictToContacts: on })} className="mb-1" />
        {error && <div className="text-xs text-danger-fg mb-1">{error}</div>}
        <div className="flex justify-end">
          <Button disabled={busy} onClick={() => { void save(); }}>保存</Button>
        </div>
      </div>
    </>
  );
}

// ブロック（設定の中の1画面）：そのアカウントのブロック（差出人のメールをゴミ箱か迷惑メールへ送る Gmail のフィルター）の一覧・追加・解除。
// 機能は 2026-12-15 までアカウントの画面の中にあった「ブロック」のグループと同じ
export function BlockListPage({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
  // 開いたとき、まだ読めていなければ Gmail のフィルターを読む
  useEffect(() => {
    const st = (app.state.filtersByAccount as Record<string, AccountFilters>)[account];
    if (!st || st.status === "error") void app.actions.loadFilters(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたアカウントが変わったときだけ読む
  }, [account]);
  return (
    <SheetPage title="ブロック" onBack={onBack}>
      <div className="text-[11px] text-faint mb-1 truncate">{account}</div>
      <SettingsGroup footer="ブロックしたアドレスからのメールは、Gmail のフィルターで届いたときに選んだ行き先（ゴミ箱か迷惑メール）へ移ります。解除するとフィルターを消します（すでに移したメールは戻りません）">
        <BlockList app={app} account={account} />
      </SettingsGroup>
    </SheetPage>
  );
}

function BlockList({ app, account }: { app: MailAppHook; account: string }) {
  const st = (app.state.filtersByAccount as Record<string, AccountFilters>)[account];
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<BlockChoice>(DEFAULT_BLOCK_CHOICE);
  const list = st && (st.status === "ok" || st.status === "scope") ? blockedList(st.filters) : [];
  const add = async () => {
    const f = blockFilterFor(text, choice.destination);
    if (!f) { setError("アドレスの形が正しくありません"); return; }
    if (list.some(b => b.address === cleanBlockAddress(text))) { setError("すでにブロックしています"); return; }
    setBusy(true);
    const r = await app.actions.createFilters(account, [f]);
    if (r.created === 1) {
      // これまでのメールも対象にするときは、フィルターの既存適用と同じ仕組みで一回だけ当てる（失敗してもブロックは設定済み）
      if (choice.applyExisting) {
        const a = await app.actions.applyFilterToExisting(account, f.criteria, blockApplyAction(choice.destination));
        if (!a.ok) app.actions.showErrorToast(`ブロックは設定しましたが、これまでのメールを${BLOCK_DESTINATION_LABELS[choice.destination]}へ移せませんでした。時間をおいて、一度解除してからもう一度追加してください。`);
        else app.actions.showInfoToast(`これまでのメール${a.count}通を${BLOCK_DESTINATION_LABELS[choice.destination]}へ移しました${a.more ? "（多いため一部だけ）" : ""}`, 4000);
      }
      setBusy(false); setText(""); setError(null); return;
    }
    setBusy(false);
    const msg = r.scope ? "Gmail のフィルターを変える権限がありません。このアカウントで再ログインしてください" : "ブロックできませんでした。通信を確かめて、もう一度追加してください";
    setError(msg);
    app.actions.showErrorToast(msg);
  };
  const remove = async (id: string) => {
    setBusy(true);
    const r = await app.actions.deleteFilter(account, id);
    setBusy(false);
    if (!r.ok) app.actions.showErrorToast(r.scope ? "Gmail のフィルターを変える権限がありません。このアカウントで再ログインしてください" : "解除できませんでした。通信を確かめて、もう一度押してください");
  };
  return (
    <div className={pad}>
      {(!st || st.status === "loading" || st.status === "error" || st.status === "reauth") && <LoadNote status={st?.status} />}
      {list.length > 0 && (
        <div className="flex flex-col gap-1.5 mb-2">
          {list.map(b => (
            <div key={b.id} className="flex items-center gap-2 bg-sunken rounded-xl px-3 min-h-9 pointer-coarse:min-h-tap text-xs text-fg-3">
              <span className="truncate flex-1" title={b.address}>{b.address}</span>
              <span className="flex-shrink-0 text-[11px] text-faint">{BLOCK_DESTINATION_LABELS[b.destination]}へ</span>
              <button disabled={busy} aria-label={`${b.address}のブロックを解除`} onClick={() => { void remove(b.id); }} className="text-muted hover:text-fg flex-shrink-0 min-h-9 px-2 font-bold disabled:opacity-40">解除</button>
            </div>
          ))}
        </div>
      )}
      <div className="mb-3"><BlockOptions value={choice} onChange={setChoice} /></div>
      <div className="flex gap-2">
        <input
          type="email" value={text} maxLength={MAX_BLOCK_INPUT} placeholder="user@example.com"
          onChange={e => { setText(e.target.value); setError(null); }}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && !busy) void add(); }}
          className={`${input} flex-1 rounded-full px-4`}
        />
        <Button disabled={busy || !text.trim()} onClick={() => { void add(); }}>追加</Button>
      </div>
      {error && <div className="text-xs text-danger-fg mt-1">{error}</div>}
    </div>
  );
}

// Gmail の設定を読む（開いたアカウントの分だけ。アカウントの画面と、そこから進む「名前と署名」「自動返信」の画面で使う。すでに読んであれば読み直さない）
function useGmailAccountLoad(app: MailAppHook, account: string) {
  useEffect(() => {
    app.actions.loadVacation(account);
    app.actions.loadLanguage(account);
    app.actions.ensureSendAs(account);
    const st = (app.state.filtersByAccount as Record<string, AccountFilters>)[account];
    if (!st || st.status === "error") void app.actions.loadFilters(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたアカウントが変わったときだけ読む
  }, [account]);
}

// 名前と署名（設定の中の1画面。アカウントの画面の行から入る。2026-12-15 までアカウントの画面の中にあった。保存の形・Gmail への書き込みは同じ）
export function SendAsPage({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
  useGmailAccountLoad(app, account);
  const sendAs = (app.state.sendAsByAccount as Record<string, SendAsInfo[]>)[account];
  return (
    <SheetPage title="名前と署名" onBack={onBack}>
      <div className="text-[11px] text-faint mb-1 truncate">{account}</div>
      <SettingsGroup footer="送信元のアドレスごとの名前と署名です。保存すると Gmail の設定に書き込みます">
        {!sendAs ? <div className={`${pad} text-xs text-faint`}>読み込み中…</div> : sendAs.map(s => <SendAsRow key={`${s.sendAsEmail}\n${s.displayName || ""}\n${s.signature || ""}`} app={app} account={account} s={s} />)}
      </SettingsGroup>
    </SheetPage>
  );
}

// 自動返信（設定の中の1画面。保存の形・Gmail への書き込みは同じ）
export function VacationPage({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
  useGmailAccountLoad(app, account);
  const vacation = (app.state.vacationByAccount as Record<string, GmailSettingsLoad<VacationSettings>>)[account];
  return (
    <SheetPage title="自動返信" onBack={onBack}>
      <div className="text-[11px] text-faint mb-1 truncate">{account}</div>
      <SettingsGroup>
        {vacation?.status === "ok" && vacation.value
          ? <VacationForm key={JSON.stringify(vacation.value)} app={app} account={account} initial={vacation.value} />
          : <div className={pad}><LoadNote status={vacation?.status} /></div>}
      </SettingsGroup>
    </SheetPage>
  );
}

// アカウントの画面に出す Gmail の設定：名前と署名・自動返信は別画面への行（onSendAs / onVacation）、言語はここで選ぶ
export function GmailAccountSettings({ app, account, onSendAs, onVacation }: { app: MailAppHook; account: string; onSendAs: () => void; onVacation: () => void }) {
  useGmailAccountLoad(app, account);
  const vacation = (app.state.vacationByAccount as Record<string, GmailSettingsLoad<VacationSettings>>)[account];
  const language = (app.state.languageByAccount as Record<string, GmailSettingsLoad<string>>)[account];
  const [langBusy, setLangBusy] = useState(false);
  const saveLanguage = async (code: string) => {
    setLangBusy(true);
    const r = await app.actions.saveLanguage(account, code);
    setLangBusy(false);
    if (!r.ok) app.actions.showErrorToast(r.message);
  };
  const langValue = language?.value || "";
  const langOptions = langValue && !GMAIL_LANGUAGES.some(l => l.code === langValue) ? [{ code: langValue, label: langValue }, ...GMAIL_LANGUAGES] : GMAIL_LANGUAGES;
  return (
    <>
      <SettingsGroup title="Gmail の設定" footer="値は Gmail が正で、保存すると Gmail に書き込みます">
        <SettingsRow icon={<RowIcon name="pen" color="purple" />} title="名前と署名" onClick={onSendAs} />
        <SettingsRow icon={<RowIcon name="mail" color="blue" />} title="自動返信" value={vacation?.status === "ok" && vacation.value?.enableAutoReply ? "オン" : undefined} onClick={onVacation} />
      </SettingsGroup>
      <SettingsGroup title="言語">
        {language?.status === "ok"
          ? (
            <div className={pad}>
              <Select searchable label="言語" value={langValue} disabled={langBusy}
                options={langOptions.map(l => ({ value: l.code, label: l.label }))}
                onChange={v => { void saveLanguage(v); }} />
            </div>
          )
          : <div className={pad}><LoadNote status={language?.status} /></div>}
      </SettingsGroup>
    </>
  );
}
