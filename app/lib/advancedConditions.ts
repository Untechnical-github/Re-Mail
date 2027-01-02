// 検索とタブの「詳細条件」（README §14.7・§14.3）。以前の Re:Mail 独自フィルターの条件（方向・相手の名前／アドレス・差出人・宛先・件名・本文の語・期間・添付・
// 返信・転送・HTML／テキスト・未読・場所・受け取ったアドレス、条件セットの OR）を、Re:Mail を開いているあいだだけ使う絞り込みとして使う。
// フィルター（Gmail のフィルターと同期。gmailFilters.ts）とは別のもので、メールを動かさない。判定はフィルターのときと同じ messageMatchesFilter。
// 本文を取っていないメール（partial）は、本文が要る条件では一致させない（criteriaNeedsContent。README §11.1）
import type { Email } from "../types/email";
import { KEYWORD_TARGETS, keywordSearchesOf, type KeywordSearch, type ConditionSet, type FilterCriteria, type FindBarBoxKey, type OwnMatchContext, type TextField, type TextRule, type DatePreset, type AttachmentKind, type MailCategory, criteriaNeedsContent, normalizeDomain, messageMatchesFilter, setNeedsHeaderInfo } from "./filterMatch";
import { summarizeConditionSet, conditionSetLabel } from "./filterSummary";

// 検索・タブの条件セット：条件セット（AND）に、そのセットの場所・受け取ったアドレスを足したもの（2026-12-15）。
// 以前は場所・受け取ったアドレスを条件セットの外に1つだけ持っていた。OR のセットごとに違う場所・アドレスを指定できるように中へ移した。
// 以前の形（外の boxes / ownAddresses）は sanitizeAdvanced が各セットへ引き継いで読む（意味は変わらない：外の条件 AND (A OR B) ＝ (外 AND A) OR (外 AND B)）
export type AdvancedSet = ConditionSet & {
  // 場所（空・無しなら問わない）
  boxes?: FindBarBoxKey[];
  // 受け取ったアドレス（小文字。空・無しなら問わない）
  ownAddresses?: string[];
};
export type AdvancedCriteria = {
  // OR でつなぐ条件セット（空なら絞らない）
  conditionSets: AdvancedSet[];
};
export const EMPTY_ADVANCED: AdvancedCriteria = { conditionSets: [] };
export const MAX_ADVANCED_SETS = 10;
export const MAX_ADVANCED_OWN = 20;
export const MAX_TEXT_RULES = 10;
export const MAX_KEYWORD_CHARS = 200;
const BOX_KEYS: readonly FindBarBoxKey[] = ["inbox", "archive", "sent", "spam", "trash"];
export const ADVANCED_BOX_LABELS: Record<FindBarBoxKey, string> = { inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑メール", trash: "ゴミ箱" };

// ---- 条件セットの読み取り（タブの保存・検索で共通。決まった形・上限に整える） ----
const TEXT_FIELDS: readonly TextField[] = ["from", "to", "subject", "body", "attachmentName", "recipientName", "recipientAddress"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeTextRule(v: unknown): TextRule | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!TEXT_FIELDS.includes(o.field as TextField)) return null;
  if (o.mode !== "contains" && o.mode !== "not_contains") return null;
  if (typeof o.keyword !== "string" || !o.keyword.trim()) return null;
  return { field: o.field as TextField, mode: o.mode, keyword: o.keyword.slice(0, MAX_KEYWORD_CHARS) };
}

function sanitizeKeywordSearch(v: unknown): KeywordSearch | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.keyword !== "string" || !o.keyword.trim()) return null;
  if (o.mode !== "contains" && o.mode !== "not_contains") return null;
  const targets = Array.isArray(o.targets) ? KEYWORD_TARGETS.filter(t => (o.targets as unknown[]).includes(t)) : [];
  return { keyword: o.keyword.slice(0, MAX_KEYWORD_CHARS), targets: targets.length === KEYWORD_TARGETS.length ? [] : targets, mode: o.mode };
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
  const kw = sanitizeKeywordSearch(o.keywordSearch);
  if (kw) set.keywordSearch = kw;
  // 2つ目からのキーワード（2027-01-02。1つ目を含め MAX_TEXT_RULES まで。無い古い形はそのまま）
  if (kw && Array.isArray(o.extraKeywords)) {
    const extra = o.extraKeywords.slice(0, MAX_TEXT_RULES - 1).map(sanitizeKeywordSearch).filter((k): k is KeywordSearch => !!k);
    if (extra.length > 0) set.extraKeywords = extra;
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
  // 条件が1つも無いセットは「すべてのメールに一致」になるので置かない
  return Object.keys(set).length > 0 ? set : null;
}

export const MAIL_CATEGORIES: readonly MailCategory[] = ["primary", "promotions", "social", "updates", "forums"];
export const MAIL_CATEGORY_LABELS: Record<MailCategory, string> = { primary: "メイン", promotions: "プロモーション", social: "ソーシャル", updates: "新着", forums: "フォーラム" };
export const DATE_PRESETS: readonly DatePreset[] = ["today", "yesterday", "7d", "30d", "thisWeek", "thisMonth", "thisYear"];
export const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["image", "pdf", "document", "spreadsheet", "presentation", "archive", "audio", "video", "calendar"];
export const ATTACHMENT_KIND_LABELS: Record<AttachmentKind, string> = { image: "画像", pdf: "PDF", document: "文書", spreadsheet: "表計算", presentation: "プレゼン", archive: "圧縮ファイル", audio: "音声", video: "動画", calendar: "カレンダー" };

// 場所・受け取ったアドレスを整える（知らない場所・アドレスでないものは捨てる。重なりなし・上限まで）
function sanitizeBoxes(v: unknown): FindBarBoxKey[] {
  return [...new Set((Array.isArray(v) ? v : []).filter((b): b is FindBarBoxKey => BOX_KEYS.includes(b as FindBarBoxKey)))];
}
function sanitizeOwn(v: unknown): string[] {
  return [...new Set((Array.isArray(v) ? v : []).filter((a): a is string => typeof a === "string" && a.includes("@") && a.length <= 320).map(a => a.trim().toLowerCase()))].slice(0, MAX_ADVANCED_OWN);
}

// 検索・タブの条件セット1つを整える（条件セットの中身＋場所・受け取ったアドレス）。何も無ければ null
export function sanitizeAdvancedSet(v: unknown): AdvancedSet | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const set: AdvancedSet = { ...(sanitizeConditionSet(v) || {}) };
  const boxes = sanitizeBoxes(o.boxes);
  const own = sanitizeOwn(o.ownAddresses);
  if (boxes.length) set.boxes = boxes;
  if (own.length) set.ownAddresses = own;
  return Object.keys(set).length > 0 ? set : null;
}

// ---- 場所の選択肢から「送信済み」を外した（2026-12-15。方向で送信／受信を選べるため） ----
// 選択肢に出す場所。送信済みは出さない。ただし、保存済みの値に入っているときだけは出す（別の場所を混ぜて選んだ古い値を、利用者が外せるように）
export function placeChoices(current?: readonly FindBarBoxKey[]): FindBarBoxKey[] {
  return BOX_KEYS.filter(k => k !== "sent" || !!current?.includes("sent"));
}
// 保存済みの値の読み替え：場所が「送信済み」だけで方向が空なら、場所を外して方向＝送信にする（送ったメールだけ、という意味は変わらない）。
// 方向が決まっているとき・ほかの場所と混ざっているときは、そのまま（判定は今まで通り。場所の判定は送信済みを残している）
export function readSentPlace<S extends AdvancedSet>(s: S): S {
  if (s.boxes?.length !== 1 || s.boxes[0] !== "sent" || s.direction) return s;
  const { boxes: _boxes, ...rest } = s; // eslint-disable-line @typescript-eslint/no-unused-vars -- 場所だけ外す
  return { ...rest, direction: "sent" } as S;
}
// 検索の場所：初期値のまま（利用者が選び直していない）で、一覧に送信済みを出しているときは、選択肢に無い送信済みも探す（初期値は「表示中の場所＋アーカイブ」のまま）。
// 選び直したら、選んだ場所だけ
export function searchBoxesWithSent(boxes: readonly FindBarBoxKey[], shownDefaults: readonly FindBarBoxKey[], sentShown: boolean): FindBarBoxKey[] {
  return sentShown && sameBoxes(boxes, shownDefaults) && boxes.length > 0 ? [...boxes, "sent"] : [...boxes];
}

// 空の語・空の期間・空の添付名・空の場所を落とした条件セット（何も無ければ null。画面の入力から作るとき）
export function cleanConditionSet<S extends AdvancedSet>(s: S): S | null {
  const next: S & { size?: unknown; sizeRangeMb?: unknown } = { ...s };
  // 廃止したサイズ条件は、保存済みタブ・復元された古い入力に残っていても使わない（2026-12-17）
  delete next.size;
  delete next.sizeRangeMb;
  if (next.boxes !== undefined && next.boxes.length === 0) delete next.boxes;
  if (next.ownAddresses !== undefined && next.ownAddresses.length === 0) delete next.ownAddresses;
  const rules = (s.textRules || []).filter(r => r.keyword.trim());
  if (rules.length > 0) next.textRules = rules; else delete next.textRules;
  // キーワードは空の欄を除いて詰める（1つ目が空なら、入力のある次の欄が1つ目になる。2027-01-02）
  const keywords = keywordSearchesOf(s).filter(k => k.keyword.trim()).slice(0, MAX_TEXT_RULES);
  delete next.keywordSearch;
  delete next.extraKeywords;
  if (keywords.length > 0) next.keywordSearch = keywords[0];
  if (keywords.length > 1) next.extraKeywords = keywords.slice(1);
  if (next.dateRange && !next.dateRange.from && !next.dateRange.to) delete next.dateRange;
  if (next.attachmentName !== undefined && !next.attachmentName.trim()) delete next.attachmentName;
  if (next.recipientRoles !== undefined && next.recipientRoles.length === 0) delete next.recipientRoles;
  if (next.attachmentTypes !== undefined && next.attachmentTypes.length === 0) delete next.attachmentTypes;
  if (next.fromDomain !== undefined && !normalizeDomain(next.fromDomain)) delete next.fromDomain;
  return Object.keys(next).length > 0 ? next : null;
}

// ---- 検索の数字の範囲（宛先の人数。2026-12-16。数字だけの入力欄で下限・上限を入れる。添付のサイズは2026-12-17に廃止） ----
// 上限（これより上は入れられない。超えた入力はこの値に丸める）と既定値（下限0・上限＝この値。既定値のままの端は条件にしない）
export const MAX_SEARCH_RECIPIENTS = 500;
export type NumberRange = { min?: number; max?: number };
// 入力欄の文字を数にする：数字（全角も）以外は捨て、空なら undefined（＝既定値）。上限を超えたら上限に丸める
export function parseRangeInput(text: string, limit: number): number | undefined {
  const digits = String(text || "").replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, "").slice(0, 6);
  if (!digits) return undefined;
  return Math.min(Number(digits), limit);
}
// 下限が上限を超えているか（空の端は既定値として比べる）。このときは「検索」を押せない（欄を離れると下の dropInvertedEnd で直る）
export function rangeInverted(r: NumberRange | undefined, limit: number): boolean {
  return !!r && (r.min ?? 0) > (r.max ?? limit);
}
// 入力欄を離れたとき、下限が上限を超えていたら、直前まで入力していた端（edited）を捨てる（2026-12-27 本人指示。知らせは出さない）。
// 両端とも無くなれば undefined（条件なし）。超えていなければそのまま返す
export function dropInvertedEnd(r: NumberRange | undefined, edited: "min" | "max", limit: number): NumberRange | undefined {
  if (!r || !rangeInverted(r, limit)) return r;
  const next: NumberRange = { ...r };
  delete next[edited];
  return next.min === undefined && next.max === undefined ? undefined : next;
}
// 判定に使う形：既定値の端（下限0・上限＝上限値）は落とし、両端とも無ければ undefined（条件なし）
export function normalizeRange(r: NumberRange | undefined, limit: number): NumberRange | undefined {
  if (!r) return undefined;
  const out: NumberRange = {};
  if (r.min !== undefined && r.min > 0) out.min = Math.min(r.min, limit);
  if (r.max !== undefined && r.max < limit) out.max = Math.max(0, r.max);
  return out.min !== undefined || out.max !== undefined ? out : undefined;
}

// 検索の詳細条件：条件セットは1つだけ（OR を使わない。2つ目以降は捨てる）
// 入力中の空の語・既定値のままの数字の範囲などは落とす（判定に使う形）
export function searchAdvanced(c: AdvancedCriteria): AdvancedCriteria {
  const raw = c.conditionSets[0];
  if (!raw) return { ...c, conditionSets: [] };
  const withRanges: AdvancedSet = { ...raw };
  const people = normalizeRange(raw.recipientCount, MAX_SEARCH_RECIPIENTS);
  if (people) withRanges.recipientCount = people; else delete withRanges.recipientCount;
  const first = cleanConditionSet(withRanges);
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
  return c.conditionSets.length > 0;
}

// 条件セット1つを、メール自身のアカウントのフィルターの条件として見る（検索・タブは複数のアカウントにまたがる）。
// セットの場所・受け取ったアドレスは FilterCriteria の boxes / ownAddresses、残りは条件セット（何も無ければ条件セットなし＝場所などだけで絞る）
export function advancedSetCriteriaFor(s: AdvancedSet, account: string): FilterCriteria {
  const { boxes, ownAddresses, ...rest } = s;
  return {
    accountEmail: account,
    conditionSets: Object.keys(rest).length > 0 ? [rest] : [],
    ...(boxes?.length ? { boxes } : {}),
    ...(ownAddresses?.length ? { ownAddresses } : {}),
  };
}

// どれか1つの条件セット（場所・受け取ったアドレスを含む）に合えば一致（OR）
export function emailMatchesAdvanced(email: Email, c: AdvancedCriteria, defaultAccount: string, own?: OwnMatchContext): boolean {
  if (!hasAdvanced(c)) return true;
  // 本文を取っていないメールは、どれかのセットが本文を要るなら全体で一致させない（以前の、条件全体で1回見ていたときと同じ。本文を取ってから判定する）
  if (email.partial && advancedNeedsContent(c)) return false;
  const account = email.accountId || defaultAccount;
  return c.conditionSets.some(s => messageMatchesFilter(email, advancedSetCriteriaFor(s, account), defaultAccount, own));
}

export function advancedNeedsContent(c: AdvancedCriteria): boolean {
  return c.conditionSets.length > 0 && criteriaNeedsContent({ conditionSets: c.conditionSets });
}

// 本文が要る条件のとき、判定のために本文を取るメール（本文を取っていない・ほかの絞り込みに合うもの）。新しい順に limit 通まで
// ヘッダーが分からない（古いキャッシュの）メールも、取り直す対象にする（メーリングリストの条件）
export function emailsNeedingBodyForAdvanced(c: AdvancedCriteria, candidates: readonly Email[], limit: number): Email[] {
  const content = advancedNeedsContent(c);
  const needs = (e: Email) => (content && !!e.partial) || c.conditionSets.some(s => setNeedsHeaderInfo(s, e));
  return candidates
    .filter(e => !e.id.startsWith("fake-") && needs(e))
    .sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0))
    .slice(0, limit);
}

// 保存した値・画面の値を決まった形と上限に整える（タブの保存と同じ sanitizeConditionSet）。
// 以前の形（条件セットの外の boxes / ownAddresses。2026-12-13〜12-15 に保存したタブ）は、各条件セットへ引き継ぐ。
// セットが無く外の条件だけのタブは、その条件だけのセット1つにする（一致するメールは変わらない）。セットに自分の指定があればそちらを使う
export function sanitizeAdvanced(v: unknown): AdvancedCriteria {
  if (!v || typeof v !== "object") return { conditionSets: [] };
  const o = v as Record<string, unknown>;
  const outerBoxes = sanitizeBoxes(o.boxes);
  const outerOwn = sanitizeOwn(o.ownAddresses);
  const outer: Pick<AdvancedSet, "boxes" | "ownAddresses"> = { ...(outerBoxes.length ? { boxes: outerBoxes } : {}), ...(outerOwn.length ? { ownAddresses: outerOwn } : {}) };
  const sets = (Array.isArray(o.conditionSets) ? o.conditionSets : []).slice(0, MAX_ADVANCED_SETS).map(sanitizeAdvancedSet).filter((s): s is AdvancedSet => !!s);
  // 外の条件を各セットへ引き継いだあとで、場所＝送信済みだけのものを方向＝送信に読み替える（セット自身の場所が外の場所を上書きしてから）
  if (sets.length === 0) return { conditionSets: Object.keys(outer).length > 0 ? [readSentPlace(outer)] : [] };
  return { conditionSets: sets.map(s => readSentPlace({ ...outer, ...s })) };
}

// 条件セット1つの短い説明（場所・受け取ったアドレスも）
export function summarizeAdvancedSet(s: AdvancedSet): string {
  const { boxes, ownAddresses, ...rest } = s;
  const parts: string[] = [];
  if (Object.keys(rest).length > 0) parts.push(summarizeConditionSet(rest));
  if (boxes?.length) parts.push(`場所: ${boxes.map(b => ADVANCED_BOX_LABELS[b]).join("・")}`);
  if (ownAddresses?.length) parts.push(`受け取り: ${ownAddresses.join("・")}`);
  return parts.join("、") || summarizeConditionSet({});
}

// 条件セット1つの短い名前（タブの名前に使う。場所・受け取ったアドレスの @ より前も）
const BOX_SHORT: Record<FindBarBoxKey, string> = { inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑", trash: "ゴミ箱" };
export function advancedSetLabel(s: AdvancedSet): string {
  const { boxes, ownAddresses, ...rest } = s;
  return [conditionSetLabel(rest), ...(boxes || []).map(b => BOX_SHORT[b]), ...(ownAddresses || []).map(a => a.split("@")[0])].filter(Boolean).join("・");
}

