// Gmail の設定（users.settings。権限 gmail.settings.basic の範囲だけ）の値を整える純粋関数（README §9.9・§14.6）。
// - 自動返信（vacation）・表示言語（language）・送信元の名前と署名（sendAs の displayName / signature）
// - ブロック：Gmail の「ブロック」は「From がそのアドレスなら削除する」フィルター（criteria.from＋action.addLabelIds TRASH）で表される。
//   同じ形のフィルターをブロックとして読み書きするので、純正でブロックしたものは Re:Mail に、Re:Mail でブロックしたものは純正に出る
// 値はサーバー・画面のどちらでも使う（どこにも保存しない。Gmail だけが持つ）
import type { GmailFilter, GmailFilterAction, NewGmailFilter } from "./gmailFilters";
import { composeHtmlToText, textToComposeHtml } from "./composeHtml";

// ---- 上限（壊れた・巨大な値で固まらないように） ----
export const VACATION_SUBJECT_MAX = 1000;
export const VACATION_BODY_MAX = 20_000;
export const SIGNATURE_MAX = 10_000; // Gmail の署名の上限（1万文字）
export const DISPLAY_NAME_MAX = 200;
const ADDRESS_MAX = 320;

// ---- 自動返信 ----
export type VacationSettings = {
  enableAutoReply: boolean;
  responseSubject: string;
  // 本文。Gmail が HTML で持っていれば bodyHtml にも入れる（書き換えなければそのまま戻す）
  bodyText: string;
  bodyHtml: string | null;
  restrictToContacts: boolean;
  // Google Workspace の「組織内のユーザーにのみ返信」。Re:Mail では変えず、読んだ値をそのまま戻す
  restrictToDomain: boolean;
  // ミリ秒（Gmail と同じ）。null は指定なし
  startTime: number | null;
  endTime: number | null;
};

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const epoch = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
};

// Gmail の vacation（GET の応答）を画面の形にする
export function vacationFromGmail(raw: unknown): VacationSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const html = str(o.responseBodyHtml, VACATION_BODY_MAX * 4);
  const plain = str(o.responseBodyPlainText, VACATION_BODY_MAX);
  return {
    enableAutoReply: o.enableAutoReply === true,
    responseSubject: str(o.responseSubject, VACATION_SUBJECT_MAX),
    bodyText: plain || (html ? composeHtmlToText(html).replace(/\r\n/g, "\n").replace(/\n$/, "").slice(0, VACATION_BODY_MAX) : ""),
    bodyHtml: html || null,
    restrictToContacts: o.restrictToContacts === true,
    restrictToDomain: o.restrictToDomain === true,
    startTime: epoch(o.startTime),
    endTime: epoch(o.endTime),
  };
}

// 画面の値を Gmail に送る形にする（PUT はまるごと置き換えるので、すべての項目を入れる）。おかしい値は理由を返す
// originalText：読んだときの本文。本文を書き換えていなければ、Gmail の HTML の本文（書式つき）をそのまま戻す
export function vacationToGmail(v: VacationSettings, originalText?: string): { ok: true; body: Record<string, unknown> } | { ok: false; reason: string } {
  if (v.responseSubject.length > VACATION_SUBJECT_MAX) return { ok: false, reason: `件名は${VACATION_SUBJECT_MAX}文字までです` };
  if (v.bodyText.length > VACATION_BODY_MAX) return { ok: false, reason: `本文は${VACATION_BODY_MAX}文字までです` };
  if (/[\r\n]/.test(v.responseSubject)) return { ok: false, reason: "件名に改行は入れられません" };
  if (v.startTime !== null && v.endTime !== null && v.endTime <= v.startTime) return { ok: false, reason: "終了日は開始日より後にしてください" };
  if (v.enableAutoReply && !v.responseSubject.trim() && !v.bodyText.trim()) return { ok: false, reason: "件名か本文を入れてください" };
  const keepHtml = v.bodyHtml && originalText !== undefined && v.bodyText === originalText;
  const body: Record<string, unknown> = {
    enableAutoReply: v.enableAutoReply,
    responseSubject: v.responseSubject,
    restrictToContacts: v.restrictToContacts,
    restrictToDomain: v.restrictToDomain,
  };
  if (keepHtml) body.responseBodyHtml = v.bodyHtml;
  else body.responseBodyPlainText = v.bodyText;
  if (v.startTime !== null) body.startTime = String(v.startTime);
  if (v.endTime !== null) body.endTime = String(v.endTime);
  return { ok: true, body };
}

// サーバーで受け取った値（画面から来たもの）を VacationSettings に整える（型の違うものは null）
export function parseVacationInput(raw: unknown): { settings: VacationSettings; originalText?: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const s = o.settings as Record<string, unknown> | undefined;
  if (!s || typeof s !== "object") return null;
  if (typeof s.enableAutoReply !== "boolean" || typeof s.responseSubject !== "string" || typeof s.bodyText !== "string") return null;
  const time = (v: unknown): number | null | undefined => (v === null ? null : typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined);
  const startTime = time(s.startTime), endTime = time(s.endTime);
  if (startTime === undefined || endTime === undefined) return null;
  return {
    settings: {
      enableAutoReply: s.enableAutoReply,
      responseSubject: s.responseSubject.slice(0, VACATION_SUBJECT_MAX + 1),
      bodyText: s.bodyText.slice(0, VACATION_BODY_MAX + 1),
      bodyHtml: typeof s.bodyHtml === "string" ? s.bodyHtml.slice(0, VACATION_BODY_MAX * 4) : null,
      restrictToContacts: s.restrictToContacts === true,
      restrictToDomain: s.restrictToDomain === true,
      startTime, endTime,
    },
    originalText: typeof o.originalText === "string" ? o.originalText.slice(0, VACATION_BODY_MAX + 1) : undefined,
  };
}

// 日付の入力（YYYY-MM-DD・端末の時刻）とミリ秒の変換。終了日は純正と同じく「その日の終わりまで」＝次の日の 0 時（含まない）で持つ
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function dateInputToStart(v: string): number | null {
  const m = DATE_RE.exec(v);
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
}
export function dateInputToEnd(v: string): number | null {
  const m = DATE_RE.exec(v);
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1).getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
}
const pad = (n: number) => String(n).padStart(2, "0");
const toInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function startToDateInput(ms: number | null): string {
  return ms ? toInput(new Date(ms)) : "";
}
// 終了は「含まない」時刻なので、1ミリ秒前の日付を出す
export function endToDateInput(ms: number | null): string {
  return ms ? toInput(new Date(ms - 1)) : "";
}

// ---- 送信元の名前と署名 ----
export type SendAsPatch = { displayName?: string; signature?: string };

// 画面から来た値を整える（送信元のアドレスの形・名前の改行・長さ）。変えるものが無ければ null
export function parseSendAsPatch(raw: unknown): { sendAsEmail: string; patch: SendAsPatch } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "Invalid request" };
  const o = raw as Record<string, unknown>;
  const email = typeof o.sendAsEmail === "string" ? o.sendAsEmail.trim() : "";
  if (!email || email.length > ADDRESS_MAX || !/^[^\s@<>"]+@[^\s@<>"]+$/.test(email)) return { error: "Invalid request" };
  const patch: SendAsPatch = {};
  if (o.displayName !== undefined) {
    if (typeof o.displayName !== "string" || o.displayName.length > DISPLAY_NAME_MAX || /[\r\n]/.test(o.displayName)) return { error: "INVALID_NAME" };
    patch.displayName = o.displayName.trim();
  }
  if (o.signature !== undefined) {
    if (typeof o.signature !== "string" || o.signature.length > SIGNATURE_MAX) return { error: "SIGNATURE_TOO_LONG" };
    patch.signature = o.signature;
  }
  if (patch.displayName === undefined && patch.signature === undefined) return { error: "Invalid request" };
  return { sendAsEmail: email, patch };
}

// 署名の HTML を、入力欄（文字だけ）に出す文字にする
export function signatureToText(html: string | undefined): string {
  if (!html?.trim()) return "";
  return composeHtmlToText(html).replace(/\r\n/g, "\n").replace(/\n+$/, "");
}
// 文字だけで書いた署名を HTML にする（純正の署名と同じく行ごとの div）。空なら ""（署名なし）
export function textToSignatureHtml(text: string): string {
  const t = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return t.trim() ? textToComposeHtml(t) : "";
}
// 署名に、文字にすると消える書式（リンク・画像・文字の飾り）が入っているか。入っていれば、文字で書き換えると書式が外れる
export function signatureHasFormatting(html: string | undefined): boolean {
  if (!html?.trim()) return false;
  return /<(a|img|b|strong|i|em|u|s|font|span|table|ul|ol|blockquote|h[1-6])\b|style\s*=/i.test(html.slice(0, SIGNATURE_MAX * 4));
}

// ---- 表示言語 ----
// Gmail の表示言語（displayLanguage。純正の「言語」と同じ）。よく使うものだけ選べるようにする（Gmail が対応しない値は Gmail が近いものに置き換える）
export const GMAIL_LANGUAGES: readonly { code: string; label: string }[] = [
  { code: "ja", label: "日本語" },
  { code: "en", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "zh-CN", label: "中文（简体）" },
  { code: "zh-TW", label: "中文（繁體）" },
  { code: "ko", label: "한국어" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "es", label: "Español" },
  { code: "it", label: "Italiano" },
  { code: "pt-BR", label: "Português (Brasil)" },
  { code: "ru", label: "Русский" },
  { code: "th", label: "ไทย" },
  { code: "vi", label: "Tiếng Việt" },
  { code: "id", label: "Bahasa Indonesia" },
];
const LANGUAGE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;
export function isLanguageCode(v: unknown): v is string {
  return typeof v === "string" && LANGUAGE_RE.test(v);
}

// ---- ブロック（Gmail のフィルター） ----
export const MAX_BLOCK_INPUT = ADDRESS_MAX;
// ブロックに使えるアドレスか（1つのアドレスだけ。空白・括弧・OR などの検索式は入れない）
export function cleanBlockAddress(v: string): string | null {
  const a = v.trim().toLowerCase();
  if (!a || a.length > ADDRESS_MAX) return null;
  return /^[^\s@<>"(){}|,;]+@[^\s@<>"(){}|,;]+\.[^\s@<>"(){}|,;]+$/.test(a) ? a : null;
}
// ブロックの行き先：ゴミ箱（Gmail のフィルターの「削除する」＝TRASH を付ける。純正の「ブロック」と同じ）か、迷惑メール（SPAM を付ける）
export type BlockDestination = "trash" | "spam";
export const BLOCK_DESTINATIONS: readonly BlockDestination[] = ["trash", "spam"];
export const BLOCK_DESTINATION_LABELS: Record<BlockDestination, string> = { trash: "ゴミ箱", spam: "迷惑メール" };
const BLOCK_LABEL_ID: Record<BlockDestination, string> = { trash: "TRASH", spam: "SPAM" };
// ブロックのフィルター（純正の「ブロック」と同じ形：From が一致したら、ゴミ箱は削除〔TRASH〕、迷惑メールは迷惑メール〔SPAM〕）
export function blockFilterFor(address: string, destination: BlockDestination = "trash"): NewGmailFilter | null {
  const a = cleanBlockAddress(address);
  return a ? { criteria: { from: a }, action: { addLabelIds: [BLOCK_LABEL_ID[destination]] } } : null;
}
// これまでのメールにも当てるときのラベルの付け外し（フィルターの「一致するスレッドにも適用する」と同じ仕組み。迷惑メールは受信箱からも外す）
export function blockApplyAction(destination: BlockDestination): GmailFilterAction {
  return destination === "spam" ? { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] } : { addLabelIds: ["TRASH"] };
}
// ブロックのフィルターなら、ブロックしているアドレス（小文字）と行き先。条件が From だけ（アドレス1つ）で、実行が「削除」か「迷惑メール」だけのもの
export function blockOf(f: Pick<GmailFilter, "criteria" | "action">): { address: string; destination: BlockDestination } | null {
  const c = f.criteria || {};
  const keys = Object.keys(c).filter(k => (c as Record<string, unknown>)[k] !== undefined && (c as Record<string, unknown>)[k] !== "" && (c as Record<string, unknown>)[k] !== false);
  if (keys.length !== 1 || keys[0] !== "from" || typeof c.from !== "string") return null;
  const a = f.action || {};
  if (a.forward || (a.removeLabelIds && a.removeLabelIds.length > 0)) return null;
  const add = a.addLabelIds || [];
  if (add.length !== 1) return null;
  const destination = BLOCK_DESTINATIONS.find(d => BLOCK_LABEL_ID[d] === add[0]);
  if (!destination) return null;
  // 純正は「from:(a@example.com)」や「a@example.com」の形で入れる。括弧を外して1つのアドレスなら使う
  const raw = c.from.trim().replace(/^\((.*)\)$/, "$1").trim();
  const address = cleanBlockAddress(raw);
  return address ? { address, destination } : null;
}
export function blockedAddressOf(f: Pick<GmailFilter, "criteria" | "action">): string | null {
  return blockOf(f)?.address ?? null;
}
export function blockedList(filters: readonly GmailFilter[]): { id: string; address: string; destination: BlockDestination }[] {
  const out: { id: string; address: string; destination: BlockDestination }[] = [];
  for (const f of filters) {
    const b = blockOf(f);
    if (b) out.push({ id: f.id, ...b });
  }
  return out.sort((x, y) => x.address.localeCompare(y.address));
}
