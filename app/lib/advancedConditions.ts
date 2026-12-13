// 検索とタブの「詳細条件」（README §14.7・§14.3）。以前の Re:Mail 独自フィルターの条件（方向・相手の名前／アドレス・差出人・宛先・件名・本文の語・期間・添付・
// 返信・転送・HTML／テキスト・未読・場所・受け取ったアドレス、条件セットの OR）を、Re:Mail を開いているあいだだけ使う絞り込みとして使う。
// フィルター（Gmail のフィルターと同期。gmailFilters.ts）とは別のもので、メールを動かさない。判定はフィルターのときと同じ messageMatchesFilter。
// 本文を取っていないメール（partial）は、本文が要る条件では一致させない（criteriaNeedsContent。README §11.1）
import type { Email } from "../types/email";
import { type ConditionSet, type FilterCriteria, type FindBarBoxKey, type OwnMatchContext, type TextField, type TextRule, type DatePreset, type AttachmentKind, type MailCategory, criteriaNeedsContent, normalizeDomain, messageMatchesFilter, setNeedsHeaderInfo } from "./filterMatch";
import { summarizeConditionSet } from "./filterSummary";

export type AdvancedCriteria = {
  // OR でつなぐ条件セット（空なら条件セットでは絞らない）
  conditionSets: ConditionSet[];
  // 場所（空・無しなら問わない）
  boxes?: FindBarBoxKey[];
  // 受け取ったアドレス（小文字。空・無しなら問わない）
  ownAddresses?: string[];
};
export const EMPTY_ADVANCED: AdvancedCriteria = { conditionSets: [] };
export const MAX_ADVANCED_SETS = 10;
export const MAX_ADVANCED_OWN = 20;
export const MAX_TEXT_RULES = 10;
export const MAX_KEYWORD_CHARS = 200;
const BOX_KEYS: readonly FindBarBoxKey[] = ["inbox", "archive", "sent", "spam", "trash"];
export const ADVANCED_BOX_LABELS: Record<FindBarBoxKey, string> = { inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑メール", trash: "ゴミ箱" };

// ---- 条件セットの読み取り（タブの保存・検索で共通。決まった形・上限に整える） ----
const TEXT_FIELDS: readonly TextField[] = ["from", "to", "subject", "body", "recipientName", "recipientAddress"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeTextRule(v: unknown): TextRule | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!TEXT_FIELDS.includes(o.field as TextField)) return null;
  if (o.mode !== "contains" && o.mode !== "not_contains") return null;
  if (typeof o.keyword !== "string" || !o.keyword.trim()) return null;
  return { field: o.field as TextField, mode: o.mode, keyword: o.keyword.slice(0, MAX_KEYWORD_CHARS) };
}

export function sanitizeConditionSet(v: unknown): ConditionSet | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const set: ConditionSet = {};
  if (o.direction === "received" || o.direction === "sent") set.direction = o.direction;
  if (Array.isArray(o.textRules)) {
    const rules = o.textRules.slice(0, MAX_TEXT_RULES).map(sanitizeTextRule).filter((r): r is TextRule => !!r);
    if (rules.length > 0) set.textRules = rules;
  }
  if (o.dateRange && typeof o.dateRange === "object") {
    const d = o.dateRange as Record<string, unknown>;
    const from = typeof d.from === "string" && DATE_RE.test(d.from) ? d.from : undefined;
    const to = typeof d.to === "string" && DATE_RE.test(d.to) ? d.to : undefined;
    if (from || to) set.dateRange = { from, to };
  }
  for (const k of ["hasAttachment", "isReply", "isForward", "isUnread", "isStarred", "isImportant", "isGroup", "isMailingList", "isCalendarInvite", "hasLink"] as const) if (typeof o[k] === "boolean") set[k] = o[k] as boolean;
  if (o.format === "html" || o.format === "text") set.format = o.format;
  if (typeof o.category === "string" && (MAIL_CATEGORIES as readonly string[]).includes(o.category)) set.category = o.category as MailCategory;
  if (typeof o.fromDomain === "string" && normalizeDomain(o.fromDomain)) set.fromDomain = normalizeDomain(o.fromDomain);
  if (o.recipientRole === "to" || o.recipientRole === "cc" || o.recipientRole === "bcc") set.recipientRole = o.recipientRole;
  if (typeof o.datePreset === "string" && (DATE_PRESETS as readonly string[]).includes(o.datePreset)) set.datePreset = o.datePreset as DatePreset;
  if (typeof o.attachmentType === "string" && (ATTACHMENT_KINDS as readonly string[]).includes(o.attachmentType)) set.attachmentType = o.attachmentType as AttachmentKind;
  if (typeof o.attachmentName === "string" && o.attachmentName.trim()) set.attachmentName = o.attachmentName.trim().slice(0, MAX_KEYWORD_CHARS);
  if (o.size && typeof o.size === "object") {
    const z = o.size as Record<string, unknown>;
    if ((z.comparison === "larger" || z.comparison === "smaller") && typeof z.bytes === "number" && Number.isInteger(z.bytes) && z.bytes > 0 && z.bytes <= SIZE_MAX) set.size = { comparison: z.comparison, bytes: z.bytes };
  }
  // 条件が1つも無いセットは「すべてのメールに一致」になるので置かない
  return Object.keys(set).length > 0 ? set : null;
}

export const MAIL_CATEGORIES: readonly MailCategory[] = ["primary", "promotions", "social", "updates", "forums"];
export const MAIL_CATEGORY_LABELS: Record<MailCategory, string> = { primary: "メイン", promotions: "プロモーション", social: "ソーシャル", updates: "新着", forums: "フォーラム" };
export const DATE_PRESETS: readonly DatePreset[] = ["today", "yesterday", "7d", "30d", "thisWeek", "thisMonth", "thisYear"];
export const DATE_PRESET_LABELS: Record<DatePreset, string> = { today: "今日", yesterday: "昨日", "7d": "直近7日", "30d": "直近30日", thisWeek: "今週", thisMonth: "今月", thisYear: "今年" };
export const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["image", "pdf", "document", "spreadsheet", "presentation", "archive", "audio", "video", "calendar"];
export const ATTACHMENT_KIND_LABELS: Record<AttachmentKind, string> = { image: "画像", pdf: "PDF", document: "文書", spreadsheet: "表計算", presentation: "プレゼン", archive: "圧縮ファイル", audio: "音声", video: "動画", calendar: "カレンダー（.ics）" };
const SIZE_MAX = 2_147_483_647;

// 空の語・空の期間・空の添付名を落とした条件セット（何も無ければ null。画面の入力から作るとき）
export function cleanConditionSet(s: ConditionSet): ConditionSet | null {
  const next: ConditionSet = { ...s };
  const rules = (s.textRules || []).filter(r => r.keyword.trim());
  if (rules.length > 0) next.textRules = rules; else delete next.textRules;
  if (next.dateRange && !next.dateRange.from && !next.dateRange.to) delete next.dateRange;
  if (next.attachmentName !== undefined && !next.attachmentName.trim()) delete next.attachmentName;
  if (next.fromDomain !== undefined && !normalizeDomain(next.fromDomain)) delete next.fromDomain;
  return Object.keys(next).length > 0 ? next : null;
}

// 検索の詳細条件：条件セットは1つだけ（OR を使わない。2つ目以降は捨てる）
// 入力中の空の語などは落とす（判定に使う形）
export function searchAdvanced(c: AdvancedCriteria): AdvancedCriteria {
  const first = c.conditionSets[0] ? cleanConditionSet(c.conditionSets[0]) : null;
  return { ...c, conditionSets: first ? [first] : [] };
}

// 場所の選択（検索）。何も選ばなければ、すべての場所
export function matchesBoxes(box: FindBarBoxKey, boxes: readonly FindBarBoxKey[]): boolean {
  return boxes.length === 0 || boxes.includes(box);
}
export function sameBoxes(a: readonly FindBarBoxKey[], b: readonly FindBarBoxKey[]): boolean {
  return a.length === b.length && a.every(x => b.includes(x));
}

export function hasAdvanced(c: AdvancedCriteria): boolean {
  return c.conditionSets.length > 0 || (c.boxes?.length ?? 0) > 0 || (c.ownAddresses?.length ?? 0) > 0;
}

// メール自身のアカウントの条件として見る（検索・タブは複数のアカウントにまたがる）
export function advancedCriteriaFor(c: AdvancedCriteria, account: string): FilterCriteria {
  return {
    accountEmail: account,
    conditionSets: c.conditionSets,
    ...(c.boxes?.length ? { boxes: c.boxes } : {}),
    ...(c.ownAddresses?.length ? { ownAddresses: c.ownAddresses } : {}),
  };
}

export function emailMatchesAdvanced(email: Email, c: AdvancedCriteria, defaultAccount: string, own?: OwnMatchContext): boolean {
  if (!hasAdvanced(c)) return true;
  return messageMatchesFilter(email, advancedCriteriaFor(c, email.accountId || defaultAccount), defaultAccount, own);
}

export function advancedNeedsContent(c: AdvancedCriteria): boolean {
  return c.conditionSets.length > 0 && criteriaNeedsContent({ conditionSets: c.conditionSets });
}

// 本文が要る条件のとき、判定のために本文を取るメール（本文を取っていない・ほかの絞り込みに合うもの）。新しい順に limit 通まで
// ヘッダー・大きさが分からない（古いキャッシュの）メールも、取り直す対象にする（サイズ・メーリングリストの条件）
export function emailsNeedingBodyForAdvanced(c: AdvancedCriteria, candidates: readonly Email[], limit: number): Email[] {
  const content = advancedNeedsContent(c);
  const needs = (e: Email) => (content && !!e.partial) || c.conditionSets.some(s => setNeedsHeaderInfo(s, e));
  return candidates
    .filter(e => !e.id.startsWith("fake-") && needs(e))
    .sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0))
    .slice(0, limit);
}

// 保存した値・画面の値を決まった形と上限に整える（タブの保存と同じ sanitizeConditionSet）
export function sanitizeAdvanced(v: unknown): AdvancedCriteria {
  if (!v || typeof v !== "object") return { conditionSets: [] };
  const o = v as Record<string, unknown>;
  const conditionSets = (Array.isArray(o.conditionSets) ? o.conditionSets : []).slice(0, MAX_ADVANCED_SETS).map(sanitizeConditionSet).filter((s): s is ConditionSet => !!s);
  const boxes = (Array.isArray(o.boxes) ? o.boxes : []).filter((b): b is FindBarBoxKey => BOX_KEYS.includes(b as FindBarBoxKey));
  const own = (Array.isArray(o.ownAddresses) ? o.ownAddresses : []).filter((a): a is string => typeof a === "string" && a.includes("@") && a.length <= 320)
    .map(a => a.trim().toLowerCase()).slice(0, MAX_ADVANCED_OWN);
  return { conditionSets, ...(boxes.length ? { boxes: [...new Set(boxes)] } : {}), ...(own.length ? { ownAddresses: [...new Set(own)] } : {}) };
}

// 短い説明（検索の条件の帯・タブの一覧に出す）
export function summarizeAdvanced(c: AdvancedCriteria): string {
  const parts: string[] = [];
  if (c.conditionSets.length > 0) parts.push(c.conditionSets.map(summarizeConditionSet).join(" ／ または ／ "));
  if (c.boxes?.length) parts.push(`場所: ${c.boxes.map(b => ADVANCED_BOX_LABELS[b]).join("・")}`);
  if (c.ownAddresses?.length) parts.push(`受け取り: ${c.ownAddresses.join("・")}`);
  return parts.join("、") || "（詳細条件なし）";
}
