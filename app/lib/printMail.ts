// メールの印刷（純粋関数）。Gmail の印刷と同じ並び：件名、差出人、日時、宛先（Cc・Bcc は入っているときだけ）、本文。
// HTML メールは本文の HTML をそのまま使い（見た目を保つ）、テキストのメールは等幅でなく本文の折り返しのまま出す。
// 外部の画像は表示の設定と同じ allowRemote に従う（CSP で塞ぐ。lib/emailHtml.ts）
import type { Email } from "../types/email";
import { escapeHtml } from "./replyCompose";
import { preparePrintHtml, emailCsp } from "./emailHtml";

// 印刷の日時：Gmail の印刷と同じく曜日つきの長い形。読めない日付は届いた文字のまま
export function printDate(date: string): string {
  const d = new Date(date);
  if (!date || Number.isNaN(d.getTime())) return date || "";
  return new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(d);
}

const ROW = 'style="margin:2px 0;font-size:13px;line-height:1.5;word-break:break-word;"';

// 本文の上に付ける見出し（件名・差出人・日時・宛先）。値はすべて escape する
export function printHeaderHtml(email: Email): string {
  const row = (label: string, value: string | undefined) => value
    ? `<div ${ROW}><span style="color:#555;">${label}</span> ${escapeHtml(value)}</div>` : "";
  const names = (email.attachments ?? []).map((a) => a.filename).filter(Boolean);
  const subject = email.subject?.trim() ? email.subject : "(件名なし)";
  return '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;color:#000;background:#fff;border-bottom:1px solid #999;padding:0 0 10px;margin:0 0 16px;">'
    + `<div style="font-size:20px;font-weight:bold;line-height:1.4;margin:0 0 8px;word-break:break-word;">${escapeHtml(subject)}</div>`
    + row("差出人", email.from)
    + row("日時", printDate(email.date))
    + row("宛先", email.to)
    + row("Cc", email.cc)
    + row("Bcc", email.bcc)
    + (names.length > 0 ? row("添付", names.join(", ")) : "")
    + "</div>";
}

// 印刷する文書。htmlBody が無いメールは email.body のテキストを出す
export function buildPrintHtml(email: Email, htmlBody: string | null, allowRemote: boolean): string {
  const header = printHeaderHtml(email);
  if (htmlBody) return preparePrintHtml(htmlBody, allowRemote, header);
  const text = `<div style="white-space:pre-wrap;word-break:break-word;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:14px;line-height:1.6;color:#000;">${escapeHtml(email.body || "")}</div>`;
  return `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${emailCsp(false)}"><style>body{margin:0;}@page{margin:16mm;}</style></head><body>${header}${text}</body></html>`;
}
