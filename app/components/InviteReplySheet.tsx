// 予定のカードの「その他の返信」（README §13.20。2026-12-31）。Gmail の返信のオプションと同じく、回答（はい・いいえ・未定）に
// メモを付ける・繰り返しの予定で「この予定のみ」に回答する・新しい時間を提案する、を1枚で送る。
// 送れなかったときはシートを閉じず、入力を残す（失敗はトーストで知らせる。useCalendarInvites.ts）
import { useState } from "react";
import { ICS_LIMITS, type CalendarInvite, type IcsTime, type InviteResponse } from "../lib/calendarInvite";
import type { InviteState } from "../lib/calendarEvents";
import type { InviteReplyOptions } from "../hooks/useCalendarInvites";
import { Button, DatePicker, FIELD_AREA, ROW_TITLE, RadioGroup, SelectRow, Sheet, SheetFooter, SheetPage, ToggleCard, segmentClass } from "./kit";

const ANSWERS: { value: InviteResponse; label: string }[] = [
  { value: "accepted", label: "はい" },
  { value: "declined", label: "いいえ" },
  { value: "tentative", label: "未定" },
];
const pad = (n: number) => String(n).padStart(2, "0");
// 端末の時刻帯の日付と時刻
const localDate = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const localTime = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// 15分ごとの時刻（今の値が15分の区切りでなければ、それも入れる）
function timeOptions(extra: string[]): { value: string; label: string }[] {
  const set = new Set<string>();
  for (let m = 0; m < 24 * 60; m += 15) set.add(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  for (const t of extra) set.add(t);
  return [...set].sort().map(v => ({ value: v, label: v }));
}
const toIso = (date: string, time: string): string | null => {
  const ms = new Date(`${date}T${time}:00`).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

export function InviteReplySheet({ invite, state, onClose, onSend }: {
  invite: CalendarInvite; state: InviteState | undefined; onClose: () => void; onSend: (opts: InviteReplyOptions) => Promise<boolean>;
}) {
  const current = state?.response && state.response !== "needsAction" ? state.response : undefined;
  const [response, setResponse] = useState<InviteResponse | undefined>(current);
  const [comment, setComment] = useState(state?.comment || "");
  const [scope, setScope] = useState<"all" | "instance">("all");
  const [propose, setPropose] = useState(false);
  // 提案の初めの値は今の日時（カレンダーの予定があればその日時）
  const base: { start: IcsTime; end: IcsTime } = state?.start && state.end && !invite.recurrenceId ? { start: state.start, end: state.end } : invite;
  const startMs = base.start.kind === "utc" ? base.start.ms : 0, endMs = base.end.kind === "utc" ? base.end.ms : 0;
  const [date, setDate] = useState(startMs ? localDate(startMs) : "");
  const [from, setFrom] = useState(startMs ? localTime(startMs) : "09:00");
  const [to, setTo] = useState(endMs ? localTime(endMs) : "10:00");
  const [sending, setSending] = useState(false);

  // 新しい時間を提案できるのは時刻の決まった予定だけ（主催者のアドレスが要る）
  const canPropose = base.start.kind === "utc" && base.end.kind === "utc" && !!invite.organizer.email;
  // 「この予定のみ」は、カレンダーにある繰り返しの予定（1回だけの招待はもともとその回）
  const canScope = !!invite.repeat && !invite.recurrenceId && !!state?.found && !!state.recurring;
  const startIso = propose && date ? toIso(date, from) : null, endIso = propose && date ? toIso(date, to) : null;
  const proposalOk = !propose || (!!startIso && !!endIso && Date.parse(endIso) > Date.parse(startIso));
  const canSend = !sending && proposalOk && (!!response || propose);

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    const ok = await onSend({
      ...(response ? { response } : {}), comment: comment.trim(), scope: canScope ? scope : "all",
      ...(propose && startIso && endIso ? { proposal: { start: startIso, end: endIso } } : {}),
    });
    setSending(false);
    if (ok) onClose();
  };

  return (
    <Sheet open portal page onClose={onClose} label="返信" z="z-[70]">
      <SheetPage title="返信" onClose={onClose} footer={<SheetFooter><Button disabled={!canSend} onClick={() => { void send(); }}>送信</Button></SheetFooter>}>
        <div className="space-y-4">
          <div>
            <div className={`${ROW_TITLE} mb-2`}>出欠</div>
            <div className="flex gap-2" role="group" aria-label="出欠">
              {ANSWERS.map(a => (
                <button key={a.value} type="button" aria-pressed={response === a.value} className={segmentClass(response === a.value)}
                  onClick={() => setResponse(r => (r === a.value ? undefined : a.value))}>{a.label}</button>
              ))}
            </div>
          </div>
          {canScope && (
            <div>
              <div className={`${ROW_TITLE} mb-2`}>対象</div>
              <RadioGroup label="対象" value={scope} onChange={setScope}
                options={[{ value: "all", label: "すべての予定" }, { value: "instance", label: "この予定のみ" }]} />
            </div>
          )}
          <div>
            <label htmlFor="invite-reply-note" className={`${ROW_TITLE} block mb-2`}>メモ</label>
            <textarea id="invite-reply-note" className={FIELD_AREA} rows={3} maxLength={ICS_LIMITS.comment} value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
          {canPropose && <ToggleCard title="新しい時間を提案" checked={propose} onChange={setPropose} />}
          {canPropose && propose && (
            <div className="space-y-2">
              <div>
                <div className={`${ROW_TITLE} mb-2`}>日付</div>
                <DatePicker label="日付" value={date} onChange={setDate} />
              </div>
              <SelectRow title="開始" label="開始" value={from} onChange={setFrom} options={timeOptions([from])} />
              <SelectRow title="終了" label="終了" value={to} onChange={setTo} options={timeOptions([to])} />
            </div>
          )}
        </div>
      </SheetPage>
    </Sheet>
  );
}
