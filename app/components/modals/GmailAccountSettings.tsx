// 設定画面のアカウントのタブに出す Gmail の設定（README §14.6）。値は Gmail が正で、開いたときに読み、保存で Gmail に書く。
// 送信元の名前と署名（sendAs ごと）・自動返信。保存ボタンは画面に1つだけ、最下部に固定する（フィルターの保存ボタンと同じ。2026-12-18 本人指示）
import { useEffect, useState } from "react";
import { Button, DatePicker, FIELD_INPUT, RowIcon, SettingsGroup, SettingsRow, SheetFooter, SheetPage, ToggleRow } from "../kit";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { GmailSettingsLoad, GmailSettingsSaveResult } from "../../hooks/useGmailSettings";
import type { SendAsInfo } from "../../lib/replyCompose";
import {
  type VacationSettings, SIGNATURE_MAX, DISPLAY_NAME_MAX, VACATION_SUBJECT_MAX, VACATION_BODY_MAX,
  signatureToText, textToSignatureHtml, signatureHasFormatting,
  dateInputToStart, dateInputToEnd, startToDateInput, endToDateInput,
} from "../../lib/gmailSettings";

const pad = "px-4 py-3";
// 複数行の欄（署名・本文）。1行の欄はほかの画面と同じ FIELD_INPUT
const textarea = "w-full min-w-0 min-h-tap bg-sunken text-sm text-fg px-4 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary";

function LoadNote({ status }: { status: GmailSettingsLoad<unknown>["status"] | undefined }) {
  if (status === "loading" || status === undefined) return <div className="text-xs text-faint">読み込み中…</div>;
  if (status === "scope") return <div className="text-xs text-pin">Gmail の設定を読む権限がありません。このアカウントで再ログインしてください</div>;
  if (status === "reauth") return <div className="text-xs text-pin">ログインが切れています。このアカウントで再ログインしてください</div>;
  return <div className="text-xs text-danger-fg">読み込めませんでした。設定を開き直してください</div>;
}

type SendAsDraft = { name: string; sig: string };

// 送信元ごとの名前と署名（署名は作成画面で差出人に合わせて入る署名と同じもの）。
// 複数アドレス分あっても保存は最下部に固定した1つのボタンでまとめて行う（2026-12-18）
function SendAsForm({ app, account, sendAs, onBack }: { app: MailAppHook; account: string; sendAs: SendAsInfo[]; onBack: () => void }) {
  const initial = () => Object.fromEntries(sendAs.map(s => [s.sendAsEmail, { name: s.displayName || "", sig: signatureToText(s.signature) }]));
  const [drafts, setDrafts] = useState<Record<string, SendAsDraft>>(initial);
  // 保存済みの値（開いたときの値と、保存できた分）。入力がこれと違うアドレスだけ保存する
  const [saved, setSaved] = useState<Record<string, SendAsDraft>>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const draftOf = (s: SendAsInfo): SendAsDraft => drafts[s.sendAsEmail] || { name: s.displayName || "", sig: signatureToText(s.signature) };
  const savedOf = (s: SendAsInfo): SendAsDraft => saved[s.sendAsEmail] || { name: s.displayName || "", sig: signatureToText(s.signature) };
  const changed = sendAs.filter(s => {
    const d = draftOf(s); const o = savedOf(s);
    return d.name.trim() !== o.name || d.sig !== o.sig;
  });
  const save = async () => {
    setBusy(true);
    let failed = false;
    for (const s of changed) {
      const d = draftOf(s); const o = savedOf(s);
      const patch: { displayName?: string; signature?: string } = {};
      if (d.name.trim() !== o.name) patch.displayName = d.name.trim();
      if (d.sig !== o.sig) patch.signature = textToSignatureHtml(d.sig);
      const r: GmailSettingsSaveResult = await app.actions.saveSendAs(account, s.sendAsEmail, patch);
      if (r.ok) {
        setSaved(prev => ({ ...prev, [s.sendAsEmail]: { name: d.name.trim(), sig: d.sig } }));
        setErrors(prev => { const next = { ...prev }; delete next[s.sendAsEmail]; return next; });
      } else {
        failed = true;
        setErrors(prev => ({ ...prev, [s.sendAsEmail]: r.message }));
        app.actions.showErrorToast(r.message);
      }
    }
    setBusy(false);
    if (!failed) app.actions.showInfoToast("保存しました");
  };
  return (
    <SheetPage title="名前と署名" onBack={onBack}
      footer={<SheetFooter><Button disabled={busy || changed.length === 0} onClick={() => { void save(); }}>{busy ? "保存しています…" : "保存"}</Button></SheetFooter>}>
      <SettingsGroup footer="送信元のアドレスごとの名前と署名です。保存すると Gmail の設定に書き込みます">
        {sendAs.map(s => {
          const d = draftOf(s);
          const sigChanged = d.sig !== savedOf(s).sig;
          const set = (patch: Partial<SendAsDraft>) => setDrafts(prev => ({ ...prev, [s.sendAsEmail]: { ...d, ...patch } }));
          return (
            <div key={s.sendAsEmail} className={pad}>
              <div className="text-xs font-bold text-fg-3 mb-1.5 break-all">{s.sendAsEmail}</div>
              <input value={d.name} maxLength={DISPLAY_NAME_MAX} onChange={e => set({ name: e.target.value })} placeholder="名前" className={`${FIELD_INPUT} mb-2`} />
              <textarea value={d.sig} maxLength={SIGNATURE_MAX} rows={3} onChange={e => set({ sig: e.target.value })} placeholder="署名" className={`${textarea} resize-y`} />
              {sigChanged && signatureHasFormatting(s.signature) && <div className="text-xs text-pin mt-1">保存すると署名のリンク・画像・書式が外れます</div>}
              {errors[s.sendAsEmail] && <div className="text-xs text-danger-fg mt-1">{errors[s.sendAsEmail]}</div>}
            </div>
          );
        })}
      </SettingsGroup>
    </SheetPage>
  );
}

function VacationForm({ app, account, initial, onBack }: { app: MailAppHook; account: string; initial: VacationSettings; onBack: () => void }) {
  const [v, setV] = useState(initial);
  const [start, setStart] = useState(startToDateInput(initial.startTime));
  const [end, setEnd] = useState(endToDateInput(initial.endTime));
  // 保存済みの値（開いたときの値と、保存できた分）。何も変わっていなければ保存ボタンは押せない（名前と署名と同じ。2026-12-18）
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed =
    v.enableAutoReply !== saved.enableAutoReply ||
    v.responseSubject !== saved.responseSubject ||
    v.bodyText !== saved.bodyText ||
    v.restrictToContacts !== saved.restrictToContacts ||
    start !== startToDateInput(saved.startTime) ||
    end !== endToDateInput(saved.endTime);
  const save = async () => {
    const settings: VacationSettings = { ...v, startTime: start ? dateInputToStart(start) : null, endTime: end ? dateInputToEnd(end) : null };
    setBusy(true);
    const r = await app.actions.saveVacation(account, settings, saved.bodyText);
    setBusy(false);
    if (r.ok) { setSaved(settings); setError(null); app.actions.showInfoToast("保存しました"); }
    else { setError(r.message); app.actions.showErrorToast(r.message); }
  };
  return (
    <SheetPage title="自動返信" onBack={onBack}
      footer={<SheetFooter><Button disabled={busy || !changed} onClick={() => { void save(); }}>{busy ? "保存しています…" : "保存"}</Button></SheetFooter>}>
      <SettingsGroup>
        <ToggleRow title="自動返信をオンにする" checked={v.enableAutoReply} onChange={on => setV({ ...v, enableAutoReply: on })} />
        <div className={pad}>
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 items-center mb-3 text-xs text-muted">
            <span>開始</span>
            <DatePicker label="開始日" value={start} onChange={setStart} />
            <span>終了</span>
            <DatePicker label="終了日" value={end} onChange={setEnd} />
          </div>
          <input value={v.responseSubject} maxLength={VACATION_SUBJECT_MAX} onChange={e => setV({ ...v, responseSubject: e.target.value })} placeholder="件名" className={`${FIELD_INPUT} mb-2`} />
          <textarea value={v.bodyText} maxLength={VACATION_BODY_MAX} rows={4} onChange={e => setV({ ...v, bodyText: e.target.value })} placeholder="本文" className={`${textarea} resize-y`} />
        </div>
        <ToggleRow title="連絡先にだけ返信する" checked={v.restrictToContacts} onChange={on => setV({ ...v, restrictToContacts: on })} />
        {error && <div className={`${pad} text-xs text-danger-fg`}>{error}</div>}
      </SettingsGroup>
    </SheetPage>
  );
}

// Gmail の設定を読む（開いたアカウントの分だけ。アカウントの画面と、そこから進む「名前と署名」「自動返信」の画面で使う。すでに読んであれば読み直さない）
function useGmailAccountLoad(app: MailAppHook, account: string) {
  useEffect(() => {
    app.actions.loadVacation(account);
    app.actions.ensureSendAs(account);
    const st = app.state.filtersByAccount[account];
    if (!st || st.status === "error") void app.actions.loadFilters(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたアカウントが変わったときだけ読む
  }, [account]);
}

// 名前と署名（設定の中の1画面。アカウントの画面の行から入る。2026-12-15 までアカウントの画面の中にあった。保存の形・Gmail への書き込みは同じ）
export function SendAsPage({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
  useGmailAccountLoad(app, account);
  const sendAs = (app.state.sendAsByAccount as Record<string, SendAsInfo[]>)[account];
  if (!sendAs) {
    return (
      <SheetPage title="名前と署名" onBack={onBack}>
        <SettingsGroup footer="送信元のアドレスごとの名前と署名です。保存すると Gmail の設定に書き込みます">
          <div className={`${pad} text-xs text-faint`}>読み込み中…</div>
        </SettingsGroup>
      </SheetPage>
    );
  }
  return <SendAsForm app={app} account={account} sendAs={sendAs} onBack={onBack} />;
}

// 自動返信（設定の中の1画面。保存の形・Gmail への書き込みは同じ）
export function VacationPage({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
  useGmailAccountLoad(app, account);
  const vacation = (app.state.vacationByAccount as Record<string, GmailSettingsLoad<VacationSettings>>)[account];
  if (vacation?.status === "ok" && vacation.value) {
    return <VacationForm key={JSON.stringify(vacation.value)} app={app} account={account} initial={vacation.value} onBack={onBack} />;
  }
  return (
    <SheetPage title="自動返信" onBack={onBack}>
      <SettingsGroup>
        <div className={pad}><LoadNote status={vacation?.status} /></div>
      </SettingsGroup>
    </SheetPage>
  );
}

// アカウントの画面に出す Gmail の設定：名前と署名・自動返信は別画面への行（onSendAs / onVacation）
export function GmailAccountSettings({ app, account, onSendAs, onVacation }: { app: MailAppHook; account: string; onSendAs: () => void; onVacation: () => void }) {
  useGmailAccountLoad(app, account);
  const vacation = (app.state.vacationByAccount as Record<string, GmailSettingsLoad<VacationSettings>>)[account];
  return (
    <SettingsGroup title="Gmail の設定" footer="値は Gmail が正で、保存すると Gmail に書き込みます">
      <SettingsRow icon={<RowIcon name="pen" color="purple" />} title="名前と署名" onClick={onSendAs} />
      <SettingsRow icon={<RowIcon name="mail" color="blue" />} title="自動返信" value={vacation?.status === "ok" && vacation.value?.enableAutoReply ? "オン" : undefined} onClick={onVacation} />
    </SettingsGroup>
  );
}
