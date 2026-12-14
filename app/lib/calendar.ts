// 内製の日付選択（app/components/kit.tsx の DatePicker）の純粋な判定。README §14.1。
// 値は <input type="date"> と同じ "YYYY-MM-DD"（保存・Gmail への変換は gmailSettings.ts のまま変えない）

export type YMD = { y: number; m: number; d: number };

export const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"] as const;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// "YYYY-MM-DD" を厳密に読む（実在しない日・桁違い・前後の空白は null）
export function parseDateInput(s: string): YMD | null {
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!r) return null;
  const y = Number(r[1]), m = Number(r[2]), d = Number(r[3]);
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export function formatDateInput({ y, m, d }: YMD): string {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

// 端末の今日（時刻帯は端末のもの）
export function todayInput(now: Date = new Date()): string {
  return formatDateInput({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
}

// ボタンに出す日付の文字（読めない値は空）
export function displayDate(s: string): string {
  const v = parseDateInput(s);
  return v ? `${v.y}年${v.m}月${v.d}日` : "";
}

export function shiftMonth(y: number, m: number, delta: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + delta;
  return { y: Math.floor(idx / 12), m: (idx % 12 + 12) % 12 + 1 };
}

export function addDays(v: YMD, days: number): YMD {
  const t = new Date(Date.UTC(v.y, v.m - 1, v.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

// 月を動かす。日が月末を超えるときは月末にする（1/31 の翌月 → 2/28）
export function addMonths(v: YMD, delta: number): YMD {
  const { y, m } = shiftMonth(v.y, v.m, delta);
  return { y, m, d: Math.min(v.d, daysInMonth(y, m)) };
}

export type CalendarCell = { date: string; day: number; inMonth: boolean };

// 月の表（日曜はじまりの6週×7日＝42マス。前後の月の日も入れる）
export function monthGrid(y: number, m: number): CalendarCell[] {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const v = addDays({ y, m, d: 1 }, i - first);
    cells.push({ date: formatDateInput(v), day: v.d, inMonth: v.y === y && v.m === m });
  }
  return cells;
}

export type CalendarKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "PageUp" | "PageDown" | "Home" | "End";
export function isCalendarKey(key: string): key is CalendarKey {
  return key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown" || key === "PageUp" || key === "PageDown" || key === "Home" || key === "End";
}

// キーボードで動かした先の日。矢印＝1日・1週、PageUp/Down＝1か月、Home/End＝その週の日曜／土曜
export function moveDate(v: YMD, key: CalendarKey): YMD {
  const dow = new Date(Date.UTC(v.y, v.m - 1, v.d)).getUTCDay();
  switch (key) {
    case "ArrowLeft": return addDays(v, -1);
    case "ArrowRight": return addDays(v, 1);
    case "ArrowUp": return addDays(v, -7);
    case "ArrowDown": return addDays(v, 7);
    case "PageUp": return addMonths(v, -1);
    case "PageDown": return addMonths(v, 1);
    case "Home": return addDays(v, -dow);
    case "End": return addDays(v, 6 - dow);
  }
}

// 選べる範囲（min・max は "YYYY-MM-DD"。読めない値は無いものとして扱う）の中か。文字列の大小は日付の大小と同じ
export function inRange(date: string, min?: string, max?: string): boolean {
  if (!parseDateInput(date)) return false;
  if (min && parseDateInput(min) && date < min) return false;
  if (max && parseDateInput(max) && date > max) return false;
  return true;
}
