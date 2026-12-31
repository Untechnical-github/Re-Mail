// 予定のカードのその日の予定表（README §13.20。2026-12-31）。Gmail のカードの日表示と同じく、その日の時間軸に
// この招待（選んだ色）とほかの予定（主カレンダーと Google カレンダーで表示しているほかのカレンダー）を並べ、重なる予定は横に並べる。
// 終日の予定は時間軸の上。時間軸は4時間ぶんの高さでスクロールでき、初めは招待の1時間前（終日の招待は8時）から見せる
import { useEffect, useRef } from "react";
import { timeRangeText, type IcsTime } from "../lib/calendarInvite";
import { agendaConflicts, layoutAgenda, type AgendaItem } from "../lib/calendarEvents";

const HOUR_PX = 32;
const MIN_BLOCK_MS = 15 * 60_000;
const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];

type Slot = { summary: string; start: IcsTime; end: IcsTime };
type Block = { summary: string; start: IcsTime; end: IcsTime; s: number; e: number; self: boolean; busy: boolean; conflict: boolean };

export function InviteAgenda({ day, agenda, slot }: { day: string; agenda: AgendaItem[]; slot: Slot }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [y, m, d] = day.split("-").map(Number);
  // 端末の時刻帯のその日（夏時間の切り替えの日は23・25時間）
  const dayStart = new Date(y, m - 1, d).getTime(), dayEnd = new Date(y, m - 1, d + 1).getTime();
  const hours = Math.round((dayEnd - dayStart) / 3_600_000);
  const conflicts = agendaConflicts(agenda, slot.start, slot.end);
  const isConflict = (a: AgendaItem) => conflicts.includes(a);

  const allDay: { summary: string; self: boolean }[] = [
    ...(slot.start.kind === "date" ? [{ summary: slot.summary, self: true }] : []),
    ...agenda.filter(a => a.start.kind === "date").map(a => ({ summary: a.summary, self: false })),
  ];
  const blocks: Block[] = [];
  const pushBlock = (b: Slot, self: boolean, busy: boolean, conflict: boolean) => {
    if (b.start.kind !== "utc" || b.end.kind !== "utc") return;
    const s = Math.max(b.start.ms, dayStart);
    const e = Math.min(Math.max(b.end.ms, b.start.ms + MIN_BLOCK_MS), dayEnd);
    if (e <= s) return;
    blocks.push({ ...b, s, e: Math.max(e, s + MIN_BLOCK_MS), self, busy, conflict });
  };
  pushBlock(slot, true, true, false);
  for (const a of agenda) pushBlock(a, false, a.busy, isConflict(a));
  const cols = layoutAgenda(blocks.map(b => ({ start: b.s, end: b.e })));

  const slotTop = slot.start.kind === "utc" && slot.start.ms >= dayStart && slot.start.ms < dayEnd ? (slot.start.ms - dayStart) / 3_600_000 : 9;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = Math.max(0, slotTop - 1) * HOUR_PX;
  }, [slotTop, day]);

  return (
    <div className="mt-2 text-sm" aria-label="予定表">
      <div className="flex items-center gap-2">
        <span className="font-bold text-fg-2">{m}月{d}日({WEEKDAY_JA[new Date(y, m - 1, d).getDay()]})</span>
        {conflicts.length > 0 && <span className="text-xs font-bold text-danger">予定の重複</span>}
      </div>
      {allDay.length > 0 && (
        <div className="mt-1 flex flex-col gap-0.5 pl-10">
          {allDay.slice(0, 5).map((a, i) => (
            <div key={i} className={`truncate rounded px-2 py-0.5 text-xs ${a.self ? "bg-primary text-on-primary" : "bg-sunken text-fg-2"}`}>{a.summary || "(タイトルなし)"}</div>
          ))}
          {allDay.length > 5 && <div className="text-xs text-faint">ほか {allDay.length - 5}件</div>}
        </div>
      )}
      <div ref={scrollRef} className="mt-1 overflow-y-auto rounded-lg border border-line" style={{ height: HOUR_PX * 4 }}>
        <div className="relative" style={{ height: hours * HOUR_PX }}>
          {Array.from({ length: hours }, (_, h) => (
            <div key={h} className="absolute inset-x-0 border-t border-line" style={{ top: h * HOUR_PX }}>
              <span className="absolute left-1 top-0.5 text-[10px] leading-none text-faint">{h}:00</span>
            </div>
          ))}
          <div className="absolute inset-y-0 left-10 right-1">
            {blocks.map((b, i) => {
              const { col, cols: n } = cols[i];
              return (
                <div key={i} title={`${timeRangeText(b.start, b.end, b.start)} ${b.summary}`}
                  className={`absolute overflow-hidden rounded px-1.5 text-xs leading-tight ${b.self ? "bg-primary text-on-primary z-10" : `bg-sunken text-fg-2 border ${b.conflict ? "border-danger" : "border-line"}`} ${b.busy ? "" : "opacity-70"}`}
                  style={{ top: ((b.s - dayStart) / 3_600_000) * HOUR_PX + 1, height: Math.max(((b.e - b.s) / 3_600_000) * HOUR_PX - 2, 12), left: `${(col / n) * 100}%`, width: `calc(${100 / n}% - 2px)` }}>
                  <span className="font-bold">{b.summary || "(タイトルなし)"}</span>
                  <span className="ml-1 opacity-80">{timeRangeText(b.start, b.end, b.start)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
