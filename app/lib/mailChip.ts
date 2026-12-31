// メッセージ画面の吹き出しの上に出す「返信チップ」「転送チップ」の中身（2026-12-31 本人指示。README §14.4）。
// 転送メールは、本文の転送の見出し（「---------- Forwarded message ---------」〔Apple の「Begin forwarded message:」も〕から From:・Date:・Subject:・To:（・Cc:）まで）を
// 表示のときだけ本文から外し、代わりに転送チップで出す（送る・保存する本文はそのまま）。
// チップに出す項目（差出人・日時・宛先・件名）は設定の「メールの表示」で1つずつ表示／非表示を選べる（共通設定 uiPrefs の chipFrom など。既定はすべて表示）
import type { Email } from "../types/email";
import type { UiPrefs } from "./uiPrefs";
import { splitAddressList, parseAddress } from "./mime";
import { formatForwardDate } from "./replyCompose";

export type ChipField = "from" | "date" | "to" | "subject";
export const CHIP_FIELD_CHOICES: readonly { value: ChipField; label: string; pref: "chipFrom" | "chipDate" | "chipTo" | "chipSubject" }[] = [
  { value: "from", label: "差出人", pref: "chipFrom" },
  { value: "date", label: "日時", pref: "chipDate" },
  { value: "to", label: "宛先", pref: "chipTo" },
  { value: "subject", label: "件名", pref: "chipSubject" },
];

// 出す項目（保存していない＝表示。false のものだけ出さない）
export function chipFieldsShown(prefs: Pick<UiPrefs, "chipFrom" | "chipDate" | "chipTo" | "chipSubject"> | undefined): ChipField[] {
  return CHIP_FIELD_CHOICES.filter(c => prefs?.[c.pref] !== false).map(c => c.value);
}

// チップの中身（どれも表示用の文字。無ければ空）
export type ChipInfo = { from: string; date: string; to: string; subject: string };

// チップの行「差出人: 山田 太郎」。出さない項目・値の無い項目は行にしない
export function chipLines(info: ChipInfo, fields: readonly ChipField[]): string[] {
  return CHIP_FIELD_CHOICES.filter(c => fields.includes(c.value) && info[c.value].trim()).map(c => `${c.label}: ${info[c.value].trim()}`);
}

// 宛先の並びを名前（無ければアドレス）でつなぐ。長い並びで固まらないよう、読む長さと人数に上限を置く
const MAX_LIST_CHARS = 20_000;
const MAX_PEOPLE = 50;
export function peopleLabel(list: string | undefined): string {
  return splitAddressList((list || "").slice(0, MAX_LIST_CHARS)).slice(0, MAX_PEOPLE).map(e => {
    const p = parseAddress(e);
    // テキスト版の転送の見出しは、太字の差出人の名前を「*名前*」と書く（純正 Gmail と同じ変換）
    return p.name.replace(/^\*(.+)\*$/, "$1") || p.address;
  }).filter(Boolean).join(", ");
}

// 返信チップの中身（返信元のメール）
export function replyChipInfo(m: Pick<Email, "from" | "to" | "date" | "subject">): ChipInfo {
  const d = m.date ? new Date(m.date) : null;
  return { from: peopleLabel(m.from), date: formatForwardDate(d), to: peopleLabel(m.to), subject: (m.subject || "").trim() };
}

// ---- 転送の見出し ----
// 見出しを探す範囲・外す見出しの数・1つの見出しの長さ（長い本文・何重もの転送で固まらないように）
const SCAN_CHARS = 200_000;
export const MAX_FORWARD_HEADERS = 10;
const HEADER_CHARS = 4000;
const MARK = "forwarded message";
const KEYS = ["from", "date", "sent", "subject", "to", "cc"] as const;
type Key = (typeof KEYS)[number];

const decodeBasic = (s: string) => s.replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&");
const isSpace = (c: string) => c === " " || c === "\t" || c === " ";

// 「Key: 」で始まるか（大文字小文字は問わない）。始まれば Key と値の始まり
function keyAt(s: string, p: number): { key: Key; valueStart: number } | null {
  for (const k of KEYS) {
    if (s.slice(p, p + k.length + 1).toLowerCase() === `${k}:`) {
      let v = p + k.length + 1;
      while (v < s.length && isSpace(s[v])) v++;
      return { key: k, valueStart: v };
    }
  }
  return null;
}

// 改行の無い本文（一覧の抜粋）で、宛先の並び（「名前 <a@example.com>, <b@example.com>」）の終わり。
// 1文字ずつ進むだけ（正規表現の後戻りを使わない）。並びとして読めなければ start のまま
function addressListEnd(s: string, start: number, limit: number): number {
  let p = start;
  let end = start;
  for (let n = 0; n < MAX_PEOPLE; n++) {
    while (p < limit && isSpace(s[p])) p++;
    if (p >= limit) break;
    let q = p;
    // 名前（< の手前まで。100文字まで）か、< の無いアドレス（空白・カンマの手前まで）
    while (q < limit && q - p < 100 && s[q] !== "<" && s[q] !== "," && s[q] !== "\n") q++;
    if (s[q] === "<") {
      const close = s.indexOf(">", q);
      if (close < 0 || close >= limit || close - q > 320) break;
      p = close + 1;
    } else {
      let r = p;
      while (r < limit && !isSpace(s[r]) && s[r] !== "," && s[r] !== "\n") r++;
      if (!s.slice(p, r).includes("@")) break;
      p = r;
    }
    end = p;
    while (p < limit && isSpace(s[p])) p++;
    if (s[p] !== ",") break;
    p++;
  }
  return end;
}

// 次の「 Key:」（空白のあと）の位置。無ければ -1
function nextKey(s: string, from: number, limit: number): number {
  for (let p = from; p < limit; p++) {
    if ((isSpace(s[p - 1] ?? "") || s[p - 1] === "\n") && keyAt(s, p)) return p;
  }
  return -1;
}

export type ForwardHeader = ChipInfo;

// 空白だけの行を詰める：連なる空白行は1行にし、先頭・末尾の空白行は無くす（行の中身〔署名の「--」を含む〕は変えない。見出しを外した跡の表示用）
function squeezeBlankLines(text: string): string {
  const out: string[] = [];
  let blank = false;
  for (const line of text.split("\n")) {
    if (line.trim() === "") { blank = out.length > 0; continue; }
    if (blank) out.push("");
    blank = false;
    out.push(line);
  }
  return out.join("\n");
}

// 本文から転送の見出しを外した表示用の本文と、外した見出しの中身（本文に出てくる順。外側の転送が先）。
// "> " で始まる引用行の見出しは外さない（lib/mailMeta.ts の forwardedSenders と同じ）。From: が無い・終わりが読めない見出しは外さずそのまま出す
export function splitForwardHeaders(body: string | undefined): { text: string; headers: ForwardHeader[] } {
  const src = body || "";
  const scan = src.slice(0, SCAN_CHARS);
  const lower = scan.toLowerCase();
  const headers: ForwardHeader[] = [];
  const cuts: [number, number][] = [];
  let from = 0;
  while (headers.length < MAX_FORWARD_HEADERS) {
    const idx = lower.indexOf(MARK, from);
    if (idx === -1) break;
    from = idx + MARK.length;
    const lineStart = scan.lastIndexOf("\n", idx) + 1;
    if (scan.slice(lineStart, idx).trim().startsWith(">")) continue;
    // 見出しの始まり：「----------」か「Begin」（改行の詰まった抜粋では行の途中にある）
    const before = scan.slice(Math.max(lineStart, idx - 40), idx);
    const lead = /(?:-{2,}[ \t ]*|begin[ \t ]+)$/i.exec(before);
    if (!lead) continue;
    const start = idx - before.length + lead.index;
    let p = idx + MARK.length;
    while (p < scan.length && (scan[p] === "-" || scan[p] === ":" || isSpace(scan[p]))) p++;
    const limit = Math.min(scan.length, p + HEADER_CHARS);
    // 見出しが行に分かれているか（本文）、改行が詰められているか（一覧の抜粋）。行に分かれていれば値は行の終わりまで
    const markEnd = p;
    while (p < limit && (isSpace(scan[p]) || scan[p] === "\n" || scan[p] === "\r")) p++;
    const lined = scan.slice(markEnd, p).includes("\n");
    const got: Partial<Record<Key, string>> = {};
    let end = -1;
    let lastKey: Key | null = null;
    for (;;) {
      while (p < limit && (isSpace(scan[p]) || scan[p] === "\n" || scan[p] === "\r")) p++;
      const k = keyAt(scan, p);
      if (!k || got[k.key] !== undefined) break;
      const nl = scan.indexOf("\n", k.valueStart);
      const lineEnd = nl >= 0 && nl < limit ? nl : -1;
      let valueEnd: number;
      if (lined) {
        if (lineEnd >= 0) valueEnd = lineEnd;
        else if (k.key === "to" || k.key === "cc") valueEnd = scan.length <= limit ? scan.length : addressListEnd(scan, k.valueStart, limit);
        else break;
      } else if (k.key === "to" || k.key === "cc") {
        // 改行の無い抜粋では、宛先は並びの終わりまで（後ろに本文が続くため）
        valueEnd = addressListEnd(scan, k.valueStart, lineEnd >= 0 ? lineEnd : limit);
        if (valueEnd === k.valueStart) break;
      } else {
        const ahead = nextKey(scan, k.valueStart, lineEnd >= 0 ? lineEnd : limit);
        if (ahead < 0) break;
        valueEnd = ahead;
      }
      got[k.key] = decodeBasic(scan.slice(k.valueStart, valueEnd).replace(/\r/g, "").trim());
      end = valueEnd;
      lastKey = k.key;
      p = valueEnd;
    }
    // 改行の詰まった抜粋は、宛先（To:・Cc:）まで読めたときだけ外す（途中で切れた見出しの後ろを本文と取り違えない）
    if (!lined && lastKey !== "to" && lastKey !== "cc") continue;
    if (got.from === undefined || end < 0) continue;
    headers.push({ from: peopleLabel(got.from), date: got.date ?? got.sent ?? "", to: peopleLabel(got.to), subject: got.subject ?? "" });
    cuts.push([start, end]);
    from = end;
  }
  if (cuts.length === 0) return { text: src, headers };
  const parts: string[] = [];
  let at = 0;
  for (const [s, e] of cuts) { parts.push(src.slice(at, s)); at = e; }
  parts.push(src.slice(at));
  const text = squeezeBlankLines(parts.map(t => t.trim()).filter(Boolean).join("\n"));
  return { text, headers };
}

// メッセージ画面に出す本文（転送メールは見出しを外したもの）。トーク内検索もこの本文で数える
export function talkBodyText(email: Pick<Email, "body" | "isForward">): string {
  return email.isForward ? splitForwardHeaders(email.body).text : (email.body || "");
}

// HTML 版の本文から Gmail の転送の見出し（`class="gmail_attr"` の div で、中が「Forwarded message」で始まるもの）を外し、中身を返す（メールのモーダル用。表示だけで、送る本文は変えない）。
// 文字列を indexOf で探すだけ（正規表現の後戻りを使わない）。見出しの div が入れ子・長すぎ・From: が読めないものは外さない
const ATTR_MARK = "gmail_attr";
// 位置 at から dir の向きに、空白と <br>（<br/>・<br >）だけが続く間を読み飛ばした位置を返す（1文字ずつ。後戻りしない）
function skipBlankHtml(t: string, at: number, dir: 1 | -1): number {
  let p = at;
  for (;;) {
    if (dir === 1) {
      if (p < t.length && (isSpace(t[p]) || t[p] === "\n" || t[p] === "\r")) { p++; continue; }
      if (t.slice(p, p + 3).toLowerCase() === "<br") {
        const e = t.indexOf(">", p);
        if (e >= 0 && e - p <= 8 && t.slice(p + 3, e).replace(/[\s/]/g, "") === "") { p = e + 1; continue; }
      }
    } else {
      if (p > 0 && (isSpace(t[p - 1]) || t[p - 1] === "\n" || t[p - 1] === "\r")) { p--; continue; }
      if (p > 0 && t[p - 1] === ">") {
        const s = t.lastIndexOf("<", p - 1);
        if (s >= 0 && p - s <= 8 && t.slice(s, s + 3).toLowerCase() === "<br" && t.slice(s + 3, p - 1).replace(/[\s/]/g, "") === "") { p = s; continue; }
      }
    }
    return p;
  }
}
const MAX_ATTR_CHARS = 8000;
const NAMED: Record<string, string> = { "&nbsp;": " ", "&#39;": "'", "&apos;": "'" };
export function splitForwardHeadersHtml(html: string | undefined): { html: string; headers: ForwardHeader[] } {
  const src = html || "";
  const scan = src.slice(0, SCAN_CHARS);
  const headers: ForwardHeader[] = [];
  const parts: string[] = [];
  let at = 0;
  let from = 0;
  while (headers.length < MAX_FORWARD_HEADERS) {
    const idx = scan.indexOf(ATTR_MARK, from);
    if (idx < 0) break;
    from = idx + ATTR_MARK.length;
    // 開きタグの始まりは直前の200文字の中だけで探す（「<」の無い長い入力で毎回先頭まで戻らない）
    const back = Math.max(at, idx - 200);
    const rel0 = scan.slice(back, idx).lastIndexOf("<");
    const open = rel0 < 0 ? -1 : back + rel0;
    if (open < at || scan.slice(open, open + 4).toLowerCase() !== "<div" || scan.indexOf(">", open) < idx) continue;
    const innerStart = scan.indexOf(">", idx) + 1;
    if (innerStart === 0) continue;
    // 閉じタグは見出しの長さの上限の中だけで探す（閉じない <div> が並ぶ入力で、毎回末尾まで読み直さない）
    const window = scan.slice(innerStart, innerStart + MAX_ATTR_CHARS + 6);
    const rel = window.indexOf("</div>");
    if (rel < 0) continue;
    const close = innerStart + rel;
    const inner = window.slice(0, rel);
    if (inner.toLowerCase().includes("<div")) continue;
    // 改行（<br>）を残してタグを外す
    let text = "";
    let inTag = false;
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (c === "<") {
        inTag = true;
        if (inner.slice(i, i + 3).toLowerCase() === "<br") text += "\n";
      } else if (c === ">" && inTag) inTag = false;
      else if (!inTag) text += c;
    }
    for (const [k, v] of Object.entries(NAMED)) text = text.split(k).join(v);
    const got = splitForwardHeaders(text);
    if (got.headers.length !== 1 || got.text.trim()) continue;
    headers.push(got.headers[0]);
    parts.push(src.slice(at, open));
    at = close + "</div>".length;
    from = at;
  }
  if (headers.length === 0) return { html: src, headers };
  parts.push(src.slice(at));
  // 見出しを外した跡の空白行（見出しの前後の <br>・空白）を詰める
  const tidy = parts.map((t, i) => {
    let a = 0;
    let b = t.length;
    if (i > 0) a = skipBlankHtml(t, 0, 1);
    if (i < parts.length - 1) b = skipBlankHtml(t, t.length, -1);
    return a < b ? t.slice(a, b) : "";
  });
  return { html: tidy.join(""), headers };
}
