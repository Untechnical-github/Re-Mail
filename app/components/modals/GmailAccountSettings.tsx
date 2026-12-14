// 設定画面のアカウントのタブに出す Gmail の設定（README §14.6）。値は Gmail が正で、開いたときに読み、保存で Gmail に書く。
// 送信元の名前と署名（sendAs ごと）・自動返信・言語・ブロック（Gmail のフィルター。gmailSettings.ts）
import { useEffect, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { GmailSettingsLoad, GmailSettingsSaveResult } from "../../hooks/useGmailSettings";
import type { SendAsInfo } from "../../lib/replyCompose";
import type { AccountFilters } from "../../lib/gmailFilters";
import {
  type VacationSettings, GMAIL_LANGUAGES, SIGNATURE_MAX, DISPLAY_NAME_MAX, VACATION_SUBJECT_MAX, VACATION_BODY_MAX, MAX_BLOCK_INPUT,
  signatureToText, textToSignatureHtml, signatureHasFormatting, blockedList, blockFilterFor, cleanBlockAddress,
  dateInputToStart, dateInputToEnd, startToDateInput, endToDateInput,
} from "../../lib/gmailSettings";

const box = "bg-[#2B2D31] rounded p-3 mt-3";
const title = "text-sm font-bold text-gray-200 mb-2";
const input = "w-full min-w-0 bg-[#1E1F22] text-sm text-white px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-[#5865F2]";
const saveBtn = "px-3 py-2 rounded text-sm font-bold bg-[#5865F2] text-white disabled:opacity-40";
const toggleClass = (on: boolean) => `flex-1 py-2 rounded text-sm font-bold transition ${on ? "bg-[#5865F2] text-white" : "bg-[#1E1F22] text-gray-400 hover:bg-[#35373C]"}`;

function LoadNote({ status }: { status: GmailSettingsLoad<unknown>["status"] | AccountFilters["status"] | undefined }) {
  if (status === "loading" || status === undefined) return <div className="text-xs text-gray-500">読み込み中…</div>;
  if (status === "scope") return <div className="text-xs text-[#FEE75C]">Gmail の設定を読む権限がありません。このアカウントで再ログインしてください</div>;
  if (status === "reauth") return <div className="text-xs text-[#FEE75C]">ログインが切れています。このアカウントで再ログインしてください</div>;
  return <div className="text-xs text-red-400">読み込めませんでした。設定を開き直してください</div>;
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
    <div className="bg-[#1E1F22]/40 rounded p-2 mt-2">
      <div className="text-xs font-bold text-gray-300 mb-1 break-all">{s.sendAsEmail}</div>
      <input value={name} maxLength={DISPLAY_NAME_MAX} onChange={e => setName(e.target.value)} placeholder="名前" className={`${input} mb-2`} />
      <textarea value={sig} maxLength={SIGNATURE_MAX} rows={3} onChange={e => setSig(e.target.value)} placeholder="署名" className={`${input} resize-y`} />
      {sigChanged && signatureHasFormatting(s.signature) && <div className="text-[11px] text-[#FEE75C] mt-1">保存すると署名のリンク・画像・書式が外れます</div>}
      {error && <div className="text-[11px] text-red-400 mt-1">{error}</div>}
      <div className="flex justify-end mt-2">
        <button disabled={busy || (!nameChanged && !sigChanged)} onClick={() => { void save(); }} className={saveBtn}>保存</button>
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
      <div className="flex gap-2 mb-2">
        <button onClick={() => setV({ ...v, enableAutoReply: false })} className={toggleClass(!v.enableAutoReply)}>オフ</button>
        <button onClick={() => setV({ ...v, enableAutoReply: true })} className={toggleClass(v.enableAutoReply)}>オン</button>
      </div>
      <div className="flex gap-2 mb-2 items-center text-xs text-gray-400">
        <span className="flex-shrink-0">開始</span>
        <input type="date" value={start} onChange={e => setStart(e.target.value)} className={input} />
        <span className="flex-shrink-0">終了</span>
        <input type="date" value={end} onChange={e => setEnd(e.target.value)} className={input} />
      </div>
      <input value={v.responseSubject} maxLength={VACATION_SUBJECT_MAX} onChange={e => setV({ ...v, responseSubject: e.target.value })} placeholder="件名" className={`${input} mb-2`} />
      <textarea value={v.bodyText} maxLength={VACATION_BODY_MAX} rows={4} onChange={e => setV({ ...v, bodyText: e.target.value })} placeholder="本文" className={`${input} resize-y mb-2`} />
      <label className="flex items-center gap-2 text-xs text-gray-300 mb-2">
        <input type="checkbox" checked={v.restrictToContacts} onChange={e => setV({ ...v, restrictToContacts: e.target.checked })} />
        連絡先にだけ返信する
      </label>
      {error && <div className="text-[11px] text-red-400 mb-1">{error}</div>}
      <div className="flex justify-end">
        <button disabled={busy} onClick={() => { void save(); }} className={saveBtn}>保存</button>
      </div>
    </>
  );
}

function BlockList({ app, account }: { app: MailAppHook; account: string }) {
  const st = (app.state.filtersByAccount as Record<string, AccountFilters>)[account];
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = st && (st.status === "ok" || st.status === "scope") ? blockedList(st.filters) : [];
  const add = async () => {
    const f = blockFilterFor(text);
    if (!f) { setError("アドレスの形が正しくありません"); return; }
    if (list.some(b => b.address === cleanBlockAddress(text))) { setError("すでにブロックしています"); return; }
    setBusy(true);
    const r = await app.actions.createFilters(account, [f]);
    setBusy(false);
    if (r.created === 1) { setText(""); setError(null); return; }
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
    <>
      {(!st || st.status === "loading" || st.status === "error" || st.status === "reauth") && <LoadNote status={st?.status} />}
      {list.length > 0 && (
        <div className="flex flex-col gap-1 mb-2">
          {list.map(b => (
            <div key={b.id} className="flex items-center gap-2 bg-[#1E1F22] rounded px-2 py-1 text-xs text-gray-300">
              <span className="truncate flex-1" title={b.address}>{b.address}</span>
              <button disabled={busy} onClick={() => { void remove(b.id); }} className="text-gray-400 hover:text-white flex-shrink-0 disabled:opacity-40">解除</button>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <input
          type="email" value={text} maxLength={MAX_BLOCK_INPUT} placeholder="user@example.com"
          onChange={e => { setText(e.target.value); setError(null); }}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && !busy) void add(); }}
          className={`${input} flex-1`}
        />
        <button disabled={busy || !text.trim()} onClick={() => { void add(); }} className={saveBtn}>追加</button>
      </div>
      {error && <div className="text-[11px] text-red-400 mt-1">{error}</div>}
    </>
  );
}

export function GmailAccountSettings({ app, account }: { app: MailAppHook; account: string }) {
  // アカウントのタブを開いたときに Gmail から読む（ほかのアカウントの分は読まない）
  useEffect(() => {
    app.actions.loadVacation(account);
    app.actions.loadLanguage(account);
    app.actions.ensureSendAs(account);
    const st = (app.state.filtersByAccount as Record<string, AccountFilters>)[account];
    if (!st || st.status === "error") void app.actions.loadFilters(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたアカウントが変わったときだけ読む
  }, [account]);
  const sendAs = (app.state.sendAsByAccount as Record<string, SendAsInfo[]>)[account];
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
      <div className={box}>
        <div className={title}>名前と署名</div>
        {!sendAs ? <div className="text-xs text-gray-500">読み込み中…</div> : sendAs.map(s => <SendAsRow key={`${s.sendAsEmail}\n${s.displayName || ""}\n${s.signature || ""}`} app={app} account={account} s={s} />)}
      </div>
      <div className={box}>
        <div className={title}>自動返信</div>
        {vacation?.status === "ok" && vacation.value
          ? <VacationForm key={JSON.stringify(vacation.value)} app={app} account={account} initial={vacation.value} />
          : <LoadNote status={vacation?.status} />}
      </div>
      <div className={box}>
        <div className={title}>言語</div>
        {language?.status === "ok"
          ? (
            <select value={langValue} disabled={langBusy} onChange={e => { void saveLanguage(e.target.value); }} className={input}>
              {!langValue && <option value="" />}
              {langOptions.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
          )
          : <LoadNote status={language?.status} />}
      </div>
      <div className={box}>
        <div className={title}>ブロック</div>
        <BlockList app={app} account={account} />
      </div>
    </>
  );
}
