// カレンダーの招待（iCalendar。RFC 5545・iTIP の RFC 5546）を読み、本文の上の予定のカードに出す形と、
// Google カレンダーに予定が無いときに作るための形（events.import）にする（README §13.20。2026-12-31）。
// 長さ・数の決まっていない入力なので、文字数・行数・予定の数に上限を置き、後戻りの爆発する正規表現は使わない（行は indexOf と1文字ずつで読む）。
// 読めない形（時刻帯が分からない・繰り返しの1回だけで元の予定が無い・別々の予定が混ざる）は推測で作らず、
// カードの表示だけにして、カレンダーに無いときは回答できないようにする（answerable・importable）

export const ICS_LIMITS = {
  chars: 256_000, // 招待1つの文字数。超えたら読まない（カードを出さない）
  lines: 5000, // 折り返しを戻したあとの行数
  depth: 10, // BEGIN の入れ子
  events: 50, // VEVENT の数
  attendees: 500, // 予定を作るときに渡す出席者の数
  text: 1000, // タイトル・場所・名前など1項目の文字数
  description: 8000, // 予定を作るときに渡す説明の文字数（カードには出さない）
  guests: 100, // カードに出す（端末のキャッシュに置く）ゲストの数。超えた分は数だけ（guestTotal）
  comment: 2000, // 回答に付けるメモ・返事のメモの文字数
  items: 20, // いくつもの予定をまとめた .ics の、カードにする予定の数
} as const;

// 招待の読み方の版。カードに出す項目を足したら上げる（端末の本文のキャッシュの、古い版で読んだ招待を使わず取り直す。mailBodyCache.ts）。
// 2：ゲスト・返事のメモ・別日時の提案（COUNTER）・ただの予定の .ics（PUBLISH・METHOD なし）。2026-12-31
// 3：ゲストごとの回答のメモ。4：いくつもの予定をまとめた .ics（items）。2026-12-31
export const INVITE_PARSE_VERSION = 4;

export type InviteResponse = "accepted" | "declined" | "tentative";
export type InviteStatus = InviteResponse | "needsAction";
// 日時。date は終日（"YYYY-MM-DD"）、utc は時刻が決まったもの（tz は分かれば IANA の名前）、
// floating は時刻帯が分からず書かれたままの時刻（"YYYY-MM-DDTHH:MM:SS"。表示だけ）
export type IcsTime = { kind: "date"; date: string } | { kind: "utc"; ms: number; tz?: string } | { kind: "floating"; local: string };
export type InvitePerson = { name: string; email: string };
// ゲスト（Gmail のカードのゲストの一覧と同じく、主催者を先に、会議室などの設備は除く）。comment はその人の回答のメモ
export type InviteGuest = InvitePerson & { status: InviteStatus; organizer?: true; optional?: true; comment?: string };
export type InviteMethod = "REQUEST" | "CANCEL" | "REPLY" | "COUNTER" | "PUBLISH";

// カードに出す招待（本文と一緒に端末のキャッシュにも置く。mailBodyCache.ts）
export type CalendarInvite = {
  // REQUEST 招待・更新、CANCEL 中止、REPLY 返事、COUNTER 別日時の提案（start・end が提案の日時）、PUBLISH ただの予定（METHOD なしも）
  method: InviteMethod;
  uid: string;
  sequence: number;
  // 繰り返しの予定の1回だけの招待・中止（RECURRENCE-ID）
  recurrenceId?: IcsTime;
  summary: string;
  location: string;
  organizer: InvitePerson;
  start: IcsTime;
  end: IcsTime;
  // 繰り返しの文（RRULE から。読めない規則は「繰り返し」）
  repeat?: string;
  cancelled: boolean;
  // 返事のメール（REPLY）・提案のメール（COUNTER）：返事・提案をした人とその返事・メモ
  reply?: InvitePerson & { status: InviteStatus; comment?: string };
  // ゲスト（REQUEST・CANCEL・PUBLISH。上限を超えた分は guestTotal の数だけ）
  guests?: InviteGuest[];
  guestTotal?: number;
  // カレンダーの予定を探して回答できる（REQUEST で、UID が1つに決まり、1回だけの招待ならその回の時刻が分かる）
  answerable: boolean;
  // カレンダーに予定が無いとき、この招待から予定を作れる（時刻帯が分かり、繰り返しの例外を含まない）。PUBLISH は「カレンダーに追加」できる
  importable: boolean;
  // いくつもの予定をまとめたただの予定の .ics の、予定ごとの招待（2つ以上のときだけ。上の項目は最初の予定のもの）
  items?: CalendarInvite[];
};

// Google Calendar API の events.import に渡す形（サーバーだけで使う。端末にもログにも置かない）
export type GoogleEventTime = { date: string } | { dateTime: string; timeZone?: string };
export type GoogleImportEvent = {
  iCalUID: string;
  summary: string;
  location?: string;
  description?: string;
  start: GoogleEventTime;
  end: GoogleEventTime;
  recurrence?: string[];
  // PUBLISH（ただの予定）は主催者・出席者を付けずに自分の予定として入れる
  organizer?: { email: string; displayName?: string };
  attendees?: { email: string; displayName?: string; responseStatus: InviteStatus; optional?: boolean; resource?: boolean }[];
  sequence: number;
};
export type ParsedInvite = { invite: CalendarInvite; importEvent: GoogleImportEvent | null; items?: ParsedInvite[] };

type Prop = { name: string; params: Record<string, string>; value: string };
type Component = { name: string; props: Prop[]; children: Component[] };

// 折り返し（改行＋空白1文字）を戻して行に分ける
function unfold(text: string): string[] | null {
  const raw = text.split(/\r\n|\n|\r/);
  const lines: string[] = [];
  for (const l of raw) {
    if ((l.startsWith(" ") || l.startsWith("\t")) && lines.length) lines[lines.length - 1] += l.slice(1);
    else if (l) {
      if (lines.length >= ICS_LIMITS.lines) return null;
      lines.push(l);
    }
  }
  return lines;
}

// 1行（名前;パラメータ=値:値）。引用符の中の ; : は区切りにしない。前から1回なめるだけ
export function parseContentLine(line: string): Prop | null {
  const n = line.length;
  let i = 0;
  while (i < n && line[i] !== ";" && line[i] !== ":") i++;
  if (i >= n || i === 0) return null;
  const name = line.slice(0, i).toUpperCase();
  const params: Record<string, string> = {};
  while (i < n && line[i] === ";") {
    let j = i + 1;
    while (j < n && line[j] !== "=" && line[j] !== ":" && line[j] !== ";") j++;
    const pname = line.slice(i + 1, j).toUpperCase();
    let val = "";
    if (line[j] === "=") {
      j++;
      let first = true;
      while (j < n && line[j] !== ";" && line[j] !== ":") {
        let piece: string;
        if (line[j] === '"') {
          const q = line.indexOf('"', j + 1);
          if (q === -1) return null;
          piece = line.slice(j + 1, q);
          j = q + 1;
        } else {
          let k = j;
          while (k < n && line[k] !== ";" && line[k] !== ":" && line[k] !== ",") k++;
          piece = line.slice(j, k);
          j = k;
        }
        // 値が複数（,）のときは最初のものだけ使う
        if (first) { val = piece; first = false; }
        if (line[j] === ",") j++;
      }
    }
    if (pname && !(pname in params)) params[pname] = val;
    i = j;
  }
  if (line[i] !== ":") return null;
  return { name, params, value: line.slice(i + 1) };
}

function parseComponents(text: string): Component | null {
  if (text.length > ICS_LIMITS.chars) return null;
  const lines = unfold(text);
  if (!lines) return null;
  const root: Component = { name: "", props: [], children: [] };
  const stack: Component[] = [root];
  for (const line of lines) {
    const p = parseContentLine(line);
    if (!p) continue;
    const top = stack[stack.length - 1];
    if (p.name === "BEGIN") {
      if (stack.length > ICS_LIMITS.depth) return null;
      const c: Component = { name: p.value.trim().toUpperCase(), props: [], children: [] };
      top.children.push(c);
      stack.push(c);
    } else if (p.name === "END") {
      if (stack.length > 1) stack.pop();
    } else {
      top.props.push(p);
    }
  }
  return root.children.find(c => c.name === "VCALENDAR") || null;
}

const first = (c: Component, name: string): Prop | undefined => c.props.find(p => p.name === name);
const all = (c: Component, name: string): Prop[] => c.props.filter(p => p.name === name);

// TEXT の値のエスケープ（\n \, \; \\）を戻す
export function unescapeText(v: string, max: number = ICS_LIMITS.text): string {
  let out = "";
  for (let i = 0; i < v.length && out.length < max; i++) {
    const ch = v[i];
    if (ch === "\\" && i + 1 < v.length) {
      const nx = v[++i];
      out += nx === "n" || nx === "N" ? "\n" : nx;
    } else out += ch;
  }
  return out.slice(0, max);
}

// mailto: のアドレス（@ を含み、長すぎないもの）
function mailtoAddress(v: string): string {
  const s = v.trim().replace(/^mailto:/i, "").trim();
  return s.includes("@") && s.length <= 320 && !/\s/.test(s) ? s : "";
}
const personOf = (p: Prop | undefined): InvitePerson => ({ name: p ? unescapeText(p.params.CN || "").trim() : "", email: p ? mailtoAddress(p.value) : "" });

// ---- 時刻帯 ----

// Windows（Outlook・Exchange）の時刻帯の名前 → IANA。よく使われるものだけ（無いものは VTIMEZONE の規則で読む）
const WINDOWS_ZONES: Record<string, string> = {
  "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul", "China Standard Time": "Asia/Shanghai", "Taipei Standard Time": "Asia/Taipei",
  "Singapore Standard Time": "Asia/Singapore", "India Standard Time": "Asia/Kolkata", "SE Asia Standard Time": "Asia/Bangkok", "AUS Eastern Standard Time": "Australia/Sydney",
  "UTC": "UTC", "GMT Standard Time": "Europe/London", "W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest", "Pacific Standard Time": "America/Los_Angeles", "Mountain Standard Time": "America/Denver",
  "Central Standard Time": "America/Chicago", "Eastern Standard Time": "America/New_York", "Hawaiian Standard Time": "Pacific/Honolulu",
};

function isIanaZone(tz: string): boolean {
  if (!tz || tz.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// TZID を IANA の名前にする（"/mozilla.org/20050126_1/Asia/Tokyo" のような前置きは外す）。分からなければ null
export function resolveIanaZone(tzid: string): string | null {
  const t = tzid.trim();
  if (!t || t.length > 200) return null;
  if (WINDOWS_ZONES[t]) return WINDOWS_ZONES[t];
  const parts = t.split("/").filter(Boolean);
  for (let i = 0; i < parts.length && i < 6; i++) {
    const c = parts.slice(i).join("/");
    if (isIanaZone(c)) return c;
  }
  return null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
// その時刻帯での、その瞬間の UTC からのずれ（ミリ秒）
function zoneOffset(tz: string, ms: number): number {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    if (formatters.size < 50) formatters.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// その時刻帯の壁時計の時刻を UTC の形で表したミリ秒（日付・時刻の差を壁時計で数えるため）
export const wallClockMs = (ms: number, tz: string): number => Math.floor(ms / 1000) * 1000 + zoneOffset(tz, ms);

export type Local = { y: number; m: number; d: number; hh: number; mm: number; ss: number };
const wall = (l: Local) => Date.UTC(l.y, l.m - 1, l.d, l.hh, l.mm, l.ss);

// その時刻帯の壁時計の時刻 → UTC のミリ秒（夏時間の切り替えの前後も2回で合わせる）
export function localToUtc(l: Local, tz: string): number {
  const g = wall(l);
  const o1 = zoneOffset(tz, g);
  let t = g - o1;
  const o2 = zoneOffset(tz, t);
  if (o2 !== o1) t = g - o2;
  return t;
}

function parseLocal(v: string): Local | null {
  if (v.length !== 15 || v[8] !== "T" || !/^\d{8}T\d{6}$/.test(v)) return null;
  const l = { y: +v.slice(0, 4), m: +v.slice(4, 6), d: +v.slice(6, 8), hh: +v.slice(9, 11), mm: +v.slice(11, 13), ss: +v.slice(13, 15) };
  if (l.m < 1 || l.m > 12 || l.d < 1 || l.d > daysIn(l.y, l.m) || l.hh > 23 || l.mm > 59 || l.ss > 60) return null;
  return { ...l, ss: Math.min(l.ss, 59) };
}
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

// "+0900" "-0500" "+053000" → ミリ秒
function parseOffset(v: string): number | null {
  const r = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(v.trim());
  if (!r) return null;
  const ms = ((+r[2] * 60 + +r[3]) * 60 + +(r[4] || 0)) * 1000;
  return r[1] === "-" ? -ms : ms;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
type ZoneRule = { start: Local; offsetTo: number; month?: number; nth?: number; weekday?: number; until?: number; yearly: boolean };
type Zone = { rules: ZoneRule[] };

function parseRRule(v: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kv of v.slice(0, 500).split(";")) {
    const eq = kv.indexOf("=");
    if (eq > 0) out[kv.slice(0, eq).toUpperCase()] = kv.slice(eq + 1).toUpperCase();
  }
  return out;
}

// VTIMEZONE を読む（年ごとの「○月の第n○曜日」の規則と、1回だけの切り替えだけ。ほかの規則があれば読めない＝null）
function parseZone(c: Component): Zone | null {
  const rules: ZoneRule[] = [];
  for (const sub of c.children) {
    if (sub.name !== "STANDARD" && sub.name !== "DAYLIGHT") continue;
    const start = parseLocal((first(sub, "DTSTART")?.value || "").trim());
    const offsetTo = parseOffset(first(sub, "TZOFFSETTO")?.value || "");
    if (!start || offsetTo === null) return null;
    const rr = first(sub, "RRULE")?.value;
    if (!rr) { rules.push({ start, offsetTo, yearly: false }); continue; }
    const r = parseRRule(rr);
    const by = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(r.BYDAY || "");
    if (r.FREQ !== "YEARLY" || !r.BYMONTH || !/^\d{1,2}$/.test(r.BYMONTH) || !by || (r.INTERVAL && r.INTERVAL !== "1")) return null;
    const untilL = r.UNTIL ? parseLocal(r.UNTIL.replace(/Z$/, "")) : null;
    rules.push({ start, offsetTo, yearly: true, month: +r.BYMONTH, nth: by[1] ? +by[1] : 1, weekday: WEEKDAYS.indexOf(by[2]), until: untilL ? wall(untilL) : undefined });
  }
  return rules.length ? { rules } : null;
}

// その年・月の第 nth の曜日（nth が負なら後ろから）
function nthWeekday(y: number, m: number, nth: number, wd: number): number | null {
  if (nth > 0) {
    const firstWd = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const d = 1 + ((wd - firstWd + 7) % 7) + (nth - 1) * 7;
    return d <= daysIn(y, m) ? d : null;
  }
  const last = daysIn(y, m);
  const lastWd = new Date(Date.UTC(y, m - 1, last)).getUTCDay();
  const d = last - ((lastWd - wd + 7) % 7) + (nth + 1) * 7;
  return d >= 1 ? d : null;
}

// VTIMEZONE の規則で、壁時計の時刻のずれ（ミリ秒）。直前の切り替えのもの。決まらなければ null
function zoneRuleOffset(zone: Zone, l: Local): number | null {
  const distinct = new Set(zone.rules.map(r => r.offsetTo));
  if (distinct.size === 1) return zone.rules[0].offsetTo;
  const target = wall(l);
  let best: { at: number; off: number } | null = null;
  for (const r of zone.rules) {
    const onsets: number[] = [];
    if (!r.yearly) onsets.push(wall(r.start));
    else {
      for (const y of [l.y - 1, l.y]) {
        if (y < r.start.y) continue;
        const d = nthWeekday(y, r.month!, r.nth!, r.weekday!);
        if (d === null) continue;
        const at = Date.UTC(y, r.month! - 1, d, r.start.hh, r.start.mm, r.start.ss);
        if (r.until !== undefined && at > r.until) continue;
        onsets.push(at);
      }
    }
    for (const at of onsets) if (at <= target && (!best || at > best.at)) best = { at, off: r.offsetTo };
  }
  return best ? best.off : null;
}

type Zones = Map<string, Zone | null>;

function parseTime(p: Prop | undefined, zones: Zones): IcsTime | null {
  if (!p) return null;
  const v = p.value.split(",")[0].trim();
  if (/^\d{8}$/.test(v)) {
    const y = +v.slice(0, 4), m = +v.slice(4, 6), d = +v.slice(6, 8);
    if (m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
    return { kind: "date", date: `${pad(y, 4)}-${pad(m)}-${pad(d)}` };
  }
  const utc = v.endsWith("Z");
  const l = parseLocal(utc ? v.slice(0, -1) : v);
  if (!l) return null;
  if (utc) return { kind: "utc", ms: wall(l), tz: "UTC" };
  const floating: IcsTime = { kind: "floating", local: `${pad(l.y, 4)}-${pad(l.m)}-${pad(l.d)}T${pad(l.hh)}:${pad(l.mm)}:${pad(l.ss)}` };
  const tzid = p.params.TZID;
  if (!tzid) return floating;
  const iana = resolveIanaZone(tzid);
  if (iana) return { kind: "utc", ms: localToUtc(l, iana), tz: iana };
  const zone = zones.get(tzid);
  const off = zone ? zoneRuleOffset(zone, l) : null;
  return off === null ? floating : { kind: "utc", ms: wall(l) - off };
}

// DURATION（P1D・PT1H30M・P1W など）→ ミリ秒
export function parseDuration(v: string): number | null {
  const r = /^([+-])?P(?:(\d{1,4})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,6})H)?(?:(\d{1,7})M)?(?:(\d{1,8})S)?)?$/.exec(v.trim().slice(0, 64));
  if (!r || v.trim() === "P" || v.trim().endsWith("T")) return null;
  const ms = ((((+(r[2] || 0) * 7 + +(r[3] || 0)) * 24 + +(r[4] || 0)) * 60 + +(r[5] || 0)) * 60 + +(r[6] || 0)) * 1000;
  return r[1] === "-" ? -ms : ms;
}

function addMs(t: IcsTime, ms: number): IcsTime {
  if (t.kind === "utc") return { ...t, ms: t.ms + ms };
  if (t.kind === "date") {
    const [y, m, d] = t.date.split("-").map(Number);
    const x = new Date(Date.UTC(y, m - 1, d) + Math.round(ms / 86_400_000) * 86_400_000);
    return { kind: "date", date: `${pad(x.getUTCFullYear(), 4)}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}` };
  }
  const x = new Date(Date.parse(`${t.local}Z`) + ms);
  return { kind: "floating", local: x.toISOString().slice(0, 19) };
}

const timeOrder = (t: IcsTime): number => (t.kind === "utc" ? t.ms : t.kind === "date" ? Date.parse(`${t.date}T00:00:00Z`) : Date.parse(`${t.local}Z`));

// ---- 繰り返しの文 ----
const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];
export function repeatLabel(rrule: string): string {
  const r = parseRRule(rrule);
  const interval = /^\d{1,3}$/.test(r.INTERVAL || "") ? +r.INTERVAL : 1;
  const days = (r.BYDAY || "").split(",").filter(Boolean);
  const plainDays = days.every(d => WEEKDAYS.includes(d));
  const otherKeys = Object.keys(r).filter(k => !["FREQ", "INTERVAL", "BYDAY", "UNTIL", "COUNT", "WKST", "BYMONTHDAY", "BYMONTH"].includes(k));
  if (otherKeys.length) return "繰り返し";
  if (r.FREQ === "DAILY" && !days.length) return interval === 1 ? "毎日" : `${interval}日ごと`;
  if (r.FREQ === "WEEKLY" && plainDays) {
    const dayText = days.map(d => `${WEEKDAY_JA[WEEKDAYS.indexOf(d)]}曜日`).join("・");
    if (interval === 1 && days.length === 5 && ["MO", "TU", "WE", "TH", "FR"].every(d => days.includes(d))) return "毎週平日";
    return `${interval === 1 ? "毎週" : `${interval}週間ごと`}${dayText ? ` ${dayText}` : ""}`;
  }
  if (r.FREQ === "MONTHLY" && !days.length) return interval === 1 ? "毎月" : `${interval}か月ごと`;
  if (r.FREQ === "YEARLY" && !days.length) return interval === 1 ? "毎年" : `${interval}年ごと`;
  return "繰り返し";
}

const STATUS_OF: Record<string, InviteStatus> = { "NEEDS-ACTION": "needsAction", ACCEPTED: "accepted", DECLINED: "declined", TENTATIVE: "tentative" };

function googleTime(t: IcsTime, needZone: boolean): GoogleEventTime | null {
  if (t.kind === "date") return { date: t.date };
  if (t.kind !== "utc") return null;
  if (needZone && !t.tz) return null;
  const dateTime = new Date(t.ms).toISOString().replace(/\.000Z$/, "Z");
  return t.tz ? { dateTime, timeZone: t.tz } : { dateTime };
}

const isResource = (a: Prop) => { const c = (a.params.CUTYPE || "").toUpperCase(); return c === "RESOURCE" || c === "ROOM"; };
const statusOfProp = (a: Prop): InviteStatus => STATUS_OF[(a.params.PARTSTAT || "").toUpperCase()] || "needsAction";

// ゲストの一覧（Gmail と同じく主催者を先に。設備〔会議室など〕は除く。同じアドレスは1人）
function guestsOf(organizer: InvitePerson, attendees: Prop[]): { guests: InviteGuest[]; total: number } {
  const seen = new Set<string>();
  const out: InviteGuest[] = [];
  let total = 0;
  const orgKey = organizer.email.toLowerCase();
  const orgProp = orgKey ? attendees.find(a => mailtoAddress(a.value).toLowerCase() === orgKey) : undefined;
  if (orgKey) {
    seen.add(orgKey); total++;
    out.push({ ...organizer, ...(orgProp && !organizer.name ? { name: personOf(orgProp).name } : {}), status: orgProp ? statusOfProp(orgProp) : "accepted", organizer: true });
  }
  for (const a of attendees.slice(0, ICS_LIMITS.attendees)) {
    const p = personOf(a);
    const k = p.email.toLowerCase();
    if (!k || seen.has(k) || isResource(a)) continue;
    seen.add(k); total++;
    if (out.length >= ICS_LIMITS.guests) continue;
    const comment = unescapeText(a.params["X-RESPONSE-COMMENT"] || "", ICS_LIMITS.comment).trim();
    out.push({ ...p, status: statusOfProp(a), ...((a.params.ROLE || "").toUpperCase() === "OPT-PARTICIPANT" ? { optional: true as const } : {}), ...(comment ? { comment } : {}) });
  }
  return { guests: out, total };
}

// 返事・提案のメモ（Google は ATTENDEE の X-RESPONSE-COMMENT、Outlook などは COMMENT）
function commentOf(ev: Component, attendee: Prop): string {
  const raw = attendee.params["X-RESPONSE-COMMENT"] || first(ev, "COMMENT")?.value || "";
  return unescapeText(raw, ICS_LIMITS.comment).trim();
}

// 招待の文字（text/calendar）を読む。読めない形は null。METHOD が無いものはただの予定（PUBLISH）として読む。
// methodHint は Content-Type の method= の値（VCALENDAR に METHOD が無いときに使う）
export function parseInvite(text: string, methodHint = ""): ParsedInvite | null {
  const cal = parseComponents(text);
  if (!cal) return null;
  const method = ((first(cal, "METHOD")?.value || methodHint || "PUBLISH").trim().toUpperCase());
  if (method !== "REQUEST" && method !== "CANCEL" && method !== "REPLY" && method !== "COUNTER" && method !== "PUBLISH") return null;
  const zones: Zones = new Map();
  for (const c of cal.children) {
    if (c.name !== "VTIMEZONE") continue;
    const tzid = first(c, "TZID")?.value.trim();
    if (tzid && zones.size < 20) zones.set(tzid, parseZone(c));
  }
  const events = cal.children.filter(c => c.name === "VEVENT");
  if (!events.length || events.length > ICS_LIMITS.events) return null;
  // いくつもの予定をまとめたただの予定の .ics：UID ごとに1つの予定として読み、予定ごとのカードにする（items。読めない予定は飛ばす）
  if (method === "PUBLISH") {
    const groups = new Map<string, Component[]>();
    for (const e of events) {
      const u = (first(e, "UID")?.value || "").trim();
      const g = groups.get(u);
      if (g) g.push(e); else groups.set(u, [e]);
    }
    if (groups.size > 1) {
      const items = [...groups.values()].slice(0, ICS_LIMITS.items).flatMap(g => { const p = parseEvents(method, g, zones); return p ? [p] : []; });
      if (items.length <= 1) return items[0] ?? null;
      return { ...items[0], invite: { ...items[0].invite, items: items.map(i => i.invite) }, items };
    }
  }
  return parseEvents(method, events, zones);
}

// 1つの UID の予定（元の予定と、その繰り返しの例外の回）を読む
function parseEvents(method: InviteMethod, events: Component[], zones: Zones): ParsedInvite | null {
  const master = events.find(e => !first(e, "RECURRENCE-ID")) || events[0];
  const uid = (first(master, "UID")?.value || "").trim();
  if (!uid || uid.length > 1000) return null;
  const sameUid = events.every(e => (first(e, "UID")?.value || "").trim() === uid);
  const start = parseTime(first(master, "DTSTART"), zones);
  if (!start) return null;
  const durMs = first(master, "DURATION") ? parseDuration(first(master, "DURATION")!.value) : null;
  let end = parseTime(first(master, "DTEND"), zones) || (durMs !== null ? addMs(start, durMs) : null) || (start.kind === "date" ? addMs(start, 86_400_000) : start);
  // 終わりが始まりより前・種類が違う（終日と時刻）なら、始まりだけにする
  if (end.kind !== start.kind || timeOrder(end) < timeOrder(start)) end = start.kind === "date" ? addMs(start, 86_400_000) : start;
  const seqRaw = (first(master, "SEQUENCE")?.value || "0").trim();
  const sequence = /^\d{1,9}$/.test(seqRaw) ? +seqRaw : 0;
  const ridProp = first(master, "RECURRENCE-ID");
  const recurrenceId = ridProp ? parseTime(ridProp, zones) || undefined : undefined;
  const rrule = first(master, "RRULE")?.value.trim();
  const statusProp = (first(master, "STATUS")?.value || "").trim().toUpperCase();
  const cancelled = method === "CANCEL" || statusProp === "CANCELLED";
  const organizer = personOf(first(master, "ORGANIZER"));
  const attendees = all(master, "ATTENDEE");
  let reply: CalendarInvite["reply"];
  if (method === "REPLY" || method === "COUNTER") {
    const a = attendees[0];
    if (!a) return null;
    const comment = commentOf(master, a);
    reply = { ...personOf(a), status: statusOfProp(a), ...(comment ? { comment } : {}) };
  }
  const answerable = method === "REQUEST" && !cancelled && sameUid && (!ridProp || (!!recurrenceId && recurrenceId.kind !== "floating"));
  const invite: CalendarInvite = {
    method, uid, sequence, summary: unescapeText(first(master, "SUMMARY")?.value || "").trim(), location: unescapeText(first(master, "LOCATION")?.value || "").trim(),
    organizer, start, end, cancelled, answerable, importable: false,
  };
  if (recurrenceId) invite.recurrenceId = recurrenceId;
  if (rrule) invite.repeat = repeatLabel(rrule);
  if (reply) invite.reply = reply;
  if (method === "REQUEST" || method === "CANCEL" || method === "PUBLISH") {
    const { guests, total } = guestsOf(organizer, attendees);
    if (guests.length) { invite.guests = guests; invite.guestTotal = total; }
  }

  // 予定を作る形：繰り返しの例外（RECURRENCE-ID の VEVENT）・1回だけの招待・時刻帯の分からない時刻・主催者の無いものは作らない。
  // ただの予定（PUBLISH）は主催者が無くてもよく、主催者・出席者を付けずに入れる（Google から誰にも知らせが行かない）
  const publish = method === "PUBLISH" && !cancelled;
  let importEvent: GoogleImportEvent | null = null;
  const recurrenceLines = master.props.filter(p => p.name === "RRULE" || p.name === "EXDATE" || p.name === "RDATE");
  // 繰り返しの EXDATE・RDATE の時刻帯も IANA で分かるものだけ（Google に Windows の名前は渡せない）
  const recurrenceZonesOk = recurrenceLines.every(p => !p.params.TZID || resolveIanaZone(p.params.TZID) === p.params.TZID);
  const needZone = !!rrule;
  const gStart = googleTime(start, needZone), gEnd = googleTime(end, needZone);
  if ((answerable || publish) && events.length === 1 && !ridProp && gStart && gEnd && (publish || organizer.email) && recurrenceZonesOk) {
    importEvent = { iCalUID: uid, summary: invite.summary, start: gStart, end: gEnd, sequence };
    if (!publish) {
      importEvent.organizer = organizer.name ? { email: organizer.email, displayName: organizer.name } : { email: organizer.email };
      importEvent.attendees = attendees.slice(0, ICS_LIMITS.attendees).flatMap(a => {
        const p = personOf(a);
        if (!p.email) return [];
        return [{
          email: p.email, ...(p.name ? { displayName: p.name } : {}), responseStatus: statusOfProp(a),
          ...((a.params.ROLE || "").toUpperCase() === "OPT-PARTICIPANT" ? { optional: true } : {}), ...(isResource(a) ? { resource: true } : {}),
        }];
      });
    }
    if (invite.location) importEvent.location = invite.location;
    const desc = first(master, "DESCRIPTION");
    if (desc) importEvent.description = unescapeText(desc.value, ICS_LIMITS.description);
    if (recurrenceLines.length) importEvent.recurrence = recurrenceLines.slice(0, 50).map(p => {
      const tz = p.params.TZID ? `;TZID=${p.params.TZID}` : "";
      const val = p.params.VALUE ? `;VALUE=${p.params.VALUE}` : "";
      return `${p.name}${p.name === "RRULE" ? "" : `${tz}${val}`}:${p.value.trim()}`;
    });
    invite.importable = true;
  }
  return { invite, importEvent };
}

// ---- 表示 ----

const ymdOf = (date: string) => date.split("-").map(Number);
function dateText(y: number, m: number, d: number): string {
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${y}年${m}月${d}日(${WEEKDAY_JA[wd]})`;
}
type Parts = { y: number; m: number; d: number; time: string };
function partsOf(t: IcsTime, timeZone?: string): Parts {
  if (t.kind === "date") { const [y, m, d] = ymdOf(t.date); return { y, m, d, time: "" }; }
  if (t.kind === "floating") {
    const [y, m, d] = ymdOf(t.local.slice(0, 10));
    return { y, m, d, time: t.local.slice(11, 16) };
  }
  const f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(t.ms))) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, time: `${pad(+p.hour % 24)}:${p.minute}` };
}

// カードの日時の文（時刻は端末の時刻帯。timeZone はテスト用）。終日の終わりは次の日（含まない）なので1日戻す
export function inviteWhenText(start: IcsTime, end: IcsTime, timeZone?: string): string {
  if (start.kind === "date") {
    const s = partsOf(start);
    const e = end.kind === "date" ? partsOf(addMs(end, -86_400_000)) : s;
    const same = e.y === s.y && e.m === s.m && e.d === s.d;
    if (same || timeOrder(addMs(end, -86_400_000)) < timeOrder(start)) return dateText(s.y, s.m, s.d);
    return `${dateText(s.y, s.m, s.d)}～${e.y === s.y ? "" : `${e.y}年`}${e.m}月${e.d}日(${WEEKDAY_JA[new Date(Date.UTC(e.y, e.m - 1, e.d)).getUTCDay()]})`;
  }
  const s = partsOf(start, timeZone), e = partsOf(end, timeZone);
  if (timeOrder(end) <= timeOrder(start)) return `${dateText(s.y, s.m, s.d)} ${s.time}`;
  if (e.y === s.y && e.m === s.m && e.d === s.d) return `${dateText(s.y, s.m, s.d)} ${s.time}～${e.time}`;
  return `${dateText(s.y, s.m, s.d)} ${s.time}～${e.y === s.y ? "" : `${e.y}年`}${e.m}月${e.d}日(${WEEKDAY_JA[new Date(Date.UTC(e.y, e.m - 1, e.d)).getUTCDay()]}) ${e.time}`;
}

// カレンダーの予定を探して状態を読むか（回答できる招待・別日時の提案・ただの予定）。中止・返事・時刻の分からない1回は読まない
export function canLookUp(inv: CalendarInvite): boolean {
  if (inv.answerable) return true;
  if (inv.cancelled || (inv.method !== "COUNTER" && inv.method !== "PUBLISH")) return false;
  return !inv.recurrenceId || inv.recurrenceId.kind !== "floating";
}

// 重なりを調べるか（招待・提案・ただの予定。中止・返事は調べない）
export const checksConflicts = (inv: CalendarInvite): boolean => !inv.cancelled && (inv.method === "REQUEST" || inv.method === "COUNTER" || inv.method === "PUBLISH");

// 重なる予定の時刻の文。day（招待の始まり）と同じ日に始まって終わるなら時刻だけ（"10:00～11:00"）、ほかは inviteWhenText
export function timeRangeText(start: IcsTime, end: IcsTime, day: IcsTime, timeZone?: string): string {
  if (start.kind === "utc" && end.kind === "utc" && day.kind === "utc") {
    const s = partsOf(start, timeZone), e = partsOf(end, timeZone), d = partsOf(day, timeZone);
    const same = (a: Parts, b: Parts) => a.y === b.y && a.m === b.m && a.d === b.d;
    if (same(s, d) && same(e, d) && end.ms > start.ms) return `${s.time}～${e.time}`;
  }
  return inviteWhenText(start, end, timeZone);
}

// Calendar API に渡す1回の始まり（RECURRENCE-ID → events.instances の originalStart）。決まらなければ null
export function originalStartOf(t: IcsTime | undefined): string | null {
  if (!t) return null;
  if (t.kind === "date") return t.date;
  if (t.kind === "utc") return new Date(t.ms).toISOString().replace(/\.000Z$/, "Z");
  return null;
}

// Calendar API の originalStartTime（{ date } か { dateTime }）が、招待の RECURRENCE-ID と同じ回か
export function sameInstance(orig: { date?: string; dateTime?: string } | undefined, rid: IcsTime): boolean {
  if (!orig) return false;
  if (rid.kind === "date") return orig.date === rid.date;
  if (rid.kind !== "utc" || !orig.dateTime) return false;
  return Date.parse(orig.dateTime) === rid.ms;
}

// ---- 端末のキャッシュから読み戻した値を確かめる（mailBodyCache.ts）----

const str = (v: unknown, max: number = ICS_LIMITS.text): string | null => (typeof v === "string" ? v.slice(0, max) : null);
export function readIcsTime(v: unknown): IcsTime | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.kind === "date" && typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date)) return { kind: "date", date: o.date };
  if (o.kind === "utc" && typeof o.ms === "number" && Number.isFinite(o.ms)) return typeof o.tz === "string" && o.tz.length <= 64 ? { kind: "utc", ms: o.ms, tz: o.tz } : { kind: "utc", ms: o.ms };
  if (o.kind === "floating" && typeof o.local === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(o.local)) return { kind: "floating", local: o.local };
  return null;
}
function readPerson(v: unknown): InvitePerson {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { name: str(o.name) ?? "", email: str(o.email, 320) ?? "" };
}
// ゲストの一覧（端末のキャッシュ・サーバーから届いた値）。無ければ null
export function readGuests(v: unknown, total: unknown): { guests: InviteGuest[]; total: number } | null {
  if (!Array.isArray(v)) return null;
  const guests = v.slice(0, ICS_LIMITS.guests).flatMap((g): InviteGuest[] => {
    if (!g || typeof g !== "object") return [];
    const x = g as Record<string, unknown>;
    const p = readPerson(g);
    const comment = str(x.comment, ICS_LIMITS.comment);
    return p.email ? [{ ...p, status: readStatus(x.status), ...(x.organizer === true ? { organizer: true as const } : {}), ...(x.optional === true ? { optional: true as const } : {}), ...(comment ? { comment } : {}) }] : [];
  });
  if (!guests.length) return null;
  return { guests, total: typeof total === "number" && Number.isInteger(total) && total >= guests.length ? Math.min(total, 100_000) : guests.length };
}

const INVITE_METHODS: readonly InviteMethod[] = ["REQUEST", "CANCEL", "REPLY", "COUNTER", "PUBLISH"];
const readStatus = (v: unknown): InviteStatus => (v === "accepted" || v === "declined" || v === "tentative" ? v : "needsAction");
export function readInvite(v: unknown, nested = false): CalendarInvite | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!INVITE_METHODS.includes(o.method as InviteMethod)) return null;
  const uid = str(o.uid);
  const start = readIcsTime(o.start), end = readIcsTime(o.end);
  if (!uid || !start || !end || typeof o.sequence !== "number") return null;
  const inv: CalendarInvite = {
    method: o.method as InviteMethod, uid, sequence: o.sequence, summary: str(o.summary) ?? "", location: str(o.location) ?? "", organizer: readPerson(o.organizer),
    start, end, cancelled: o.cancelled === true, answerable: o.answerable === true, importable: o.importable === true,
  };
  const rid = readIcsTime(o.recurrenceId); if (rid) inv.recurrenceId = rid;
  const repeat = str(o.repeat, 100); if (repeat) inv.repeat = repeat;
  if (o.reply && typeof o.reply === "object") {
    const r = o.reply as Record<string, unknown>;
    const comment = str(r.comment, ICS_LIMITS.comment);
    inv.reply = { ...readPerson(o.reply), status: readStatus(r.status), ...(comment ? { comment } : {}) };
  }
  const g = readGuests(o.guests, o.guestTotal);
  if (g) { inv.guests = g.guests; inv.guestTotal = g.total; }
  if (!nested && Array.isArray(o.items)) {
    const items = o.items.slice(0, ICS_LIMITS.items).flatMap(i => { const x = readInvite(i, true); return x ? [x] : []; });
    if (items.length > 1) inv.items = items;
  }
  return inv;
}
