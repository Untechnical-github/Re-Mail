// 「タブを編集」で足す表示専用のタブ（README §14.3）。種類タブ（個人／グループ／スター付き）の右に並ぶ。
// 条件はフィルターと同じ（ConditionSet。画面の部品も判定の messageMatchesFilter も共通）。フィルターとは別のもので、フィルター一覧には出ない。
// タブは見せるだけで、フィルターの実行（アーカイブ・スター付けなど）はしない。条件に合うメールを含むチャットを、そのタブにチャット行で出す。
// 保存は共通設定（syncedSettings.ts の customTabs。どのアカウントでも同じ。D1 に暗号化して保存）。名前は条件から自動で付ける（保存しない）ので、
// 条件を変えれば名前も変わる
import type { Email } from "../types/email";
import { type ConditionSet, type FilterCriteria, type OwnMatchContext, type TextField, type TextRule, messageMatchesFilter, criteriaNeedsContent } from "./filterMatch";
import { conditionSetLabel } from "./filterSummary";

export type CustomTab = { id: string; conditionSets: ConditionSet[] };

// タブの数・1つのタブの条件セットの数・語の数と長さの上限（壊れた・巨大な設定で画面が固まらないため）
export const MAX_CUSTOM_TABS = 8;
export const MAX_TAB_CONDITION_SETS = 10;
export const MAX_TAB_TEXT_RULES = 10;
export const MAX_TAB_KEYWORD_CHARS = 200;
// タブの名前の最大の長さ（超えたら「…」で切る）
export const TAB_NAME_MAX_CHARS = 16;

const TAB_ID_RE = /^[a-z0-9]{4,24}$/;
const CUSTOM_VALUE_PREFIX = "custom:";

// 一覧の種類タブの値（個人・グループ・スター付き・追加したタブ）。追加したタブは `custom:<id>`
export type CustomTabValue = `custom:${string}`;
export const customTabValue = (id: string): CustomTabValue => `${CUSTOM_VALUE_PREFIX}${id}`;
export function customTabIdOf(value: string | null | undefined): string | null {
  if (typeof value !== "string" || !value.startsWith(CUSTOM_VALUE_PREFIX)) return null;
  const id = value.slice(CUSTOM_VALUE_PREFIX.length);
  return TAB_ID_RE.test(id) ? id : null;
}

export function newTabId(random: () => number = Math.random): string {
  let id = "";
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 8; i++) id += chars[Math.floor(random() * chars.length) % chars.length];
  return id;
}

// ---- 条件の読み取り（D1 から読んだ値を、決まった形・上限に整える） ----
const TEXT_FIELDS: readonly TextField[] = ["from", "to", "subject", "body", "recipientName", "recipientAddress"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeTextRule(v: unknown): TextRule | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!TEXT_FIELDS.includes(o.field as TextField)) return null;
  if (o.mode !== "contains" && o.mode !== "not_contains") return null;
  if (typeof o.keyword !== "string" || !o.keyword.trim()) return null;
  return { field: o.field as TextField, mode: o.mode, keyword: o.keyword.slice(0, MAX_TAB_KEYWORD_CHARS) };
}

export function sanitizeConditionSet(v: unknown): ConditionSet | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const set: ConditionSet = {};
  if (o.direction === "received" || o.direction === "sent") set.direction = o.direction;
  if (Array.isArray(o.textRules)) {
    const rules = o.textRules.slice(0, MAX_TAB_TEXT_RULES).map(sanitizeTextRule).filter((r): r is TextRule => !!r);
    if (rules.length > 0) set.textRules = rules;
  }
  if (o.dateRange && typeof o.dateRange === "object") {
    const d = o.dateRange as Record<string, unknown>;
    const from = typeof d.from === "string" && DATE_RE.test(d.from) ? d.from : undefined;
    const to = typeof d.to === "string" && DATE_RE.test(d.to) ? d.to : undefined;
    if (from || to) set.dateRange = { from, to };
  }
  for (const k of ["hasAttachment", "isReply", "isForward", "isUnread"] as const) if (typeof o[k] === "boolean") set[k] = o[k] as boolean;
  if (o.format === "html" || o.format === "text") set.format = o.format;
  // 条件が1つも無いセットは「すべてのメールに一致」になるので置かない
  return Object.keys(set).length > 0 ? set : null;
}

// 共通設定から読んだ customTabs を整える。形の違うもの・IDの重なり・上限を超えたもの・条件の無いタブは捨てる
export function sanitizeCustomTabs(v: unknown): CustomTab[] {
  if (!Array.isArray(v)) return [];
  const out: CustomTab[] = [];
  const seen = new Set<string>();
  for (const raw of v.slice(0, MAX_CUSTOM_TABS * 2)) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== "string" || !TAB_ID_RE.test(o.id) || seen.has(o.id)) continue;
    const sets = (Array.isArray(o.conditionSets) ? o.conditionSets : []).slice(0, MAX_TAB_CONDITION_SETS).map(sanitizeConditionSet).filter((s): s is ConditionSet => !!s);
    if (sets.length === 0) continue;
    seen.add(o.id);
    out.push({ id: o.id, conditionSets: sets });
    if (out.length >= MAX_CUSTOM_TABS) break;
  }
  return out;
}

// ---- 名前（条件から自動で付ける。条件を変えれば変わる） ----
export function customTabName(tab: Pick<CustomTab, "conditionSets">): string {
  const labels = tab.conditionSets.map(conditionSetLabel).filter(Boolean);
  const name = labels.join(" / ") || "条件なし";
  return name.length > TAB_NAME_MAX_CHARS ? `${name.slice(0, TAB_NAME_MAX_CHARS - 1)}…` : name;
}

// ---- 追加・編集・削除（保存する配列を返す。上限を超えるときは null） ----
export function addCustomTab(tabs: readonly CustomTab[], conditionSets: ConditionSet[], id: string = newTabId()): CustomTab[] | null {
  const sets = conditionSets.map(sanitizeConditionSet).filter((s): s is ConditionSet => !!s);
  if (sets.length === 0 || tabs.length >= MAX_CUSTOM_TABS || tabs.some(t => t.id === id)) return null;
  return [...tabs, { id, conditionSets: sets }];
}
export function updateCustomTab(tabs: readonly CustomTab[], id: string, conditionSets: ConditionSet[]): CustomTab[] | null {
  const sets = conditionSets.map(sanitizeConditionSet).filter((s): s is ConditionSet => !!s);
  if (sets.length === 0 || !tabs.some(t => t.id === id)) return null;
  return tabs.map(t => (t.id === id ? { id, conditionSets: sets } : t));
}
export function removeCustomTab(tabs: readonly CustomTab[], id: string): CustomTab[] {
  return tabs.filter(t => t.id !== id);
}

// 保存してある種類タブの値を、いまあるタブに照らして使える値にする（消したタブ・壊れた値は個人タブ）。
// loaded が false（タブをまだ読んでいない）のときは、追加したタブの値をそのまま返す（読んだあとに消えていたら個人タブへ戻す）
export type ChatTabValue = "individual" | "group" | "starred" | "important" | CustomTabValue;
export function resolveChatTab(saved: string | null | undefined, tabs: readonly CustomTab[], loaded: boolean): ChatTabValue {
  if (saved === "group" || saved === "starred" || saved === "important") return saved;
  const id = customTabIdOf(saved);
  if (id && (!loaded || tabs.some(t => t.id === id))) return customTabValue(id);
  return "individual";
}

// ---- 判定（フィルターと同じ messageMatchesFilter。タブは複数のアカウントにまたがるので、メール自身のアカウントのフィルターとして見る） ----
export function tabCriteriaFor(tab: Pick<CustomTab, "conditionSets">, account: string): FilterCriteria {
  return { conditionSets: tab.conditionSets, accountEmail: account };
}

// 本文が要る条件（本文の語・転送・HTML・添付・返信）があるか。本文を取っていないメール（partial）は、本文が揃うまで判定しない（messageMatchesFilter が false を返す）
export function tabNeedsContent(tab: Pick<CustomTab, "conditionSets">): boolean {
  return criteriaNeedsContent({ conditionSets: tab.conditionSets });
}

export function emailMatchesTab(email: Email, tab: Pick<CustomTab, "conditionSets">, defaultAccount: string, own?: OwnMatchContext): boolean {
  return messageMatchesFilter(email, tabCriteriaFor(tab, email.accountId || defaultAccount), defaultAccount, own);
}

// タブに出すチャット：条件に合うメール（shown：画面に出すメール＝表示中の場所のもの）を含むチャット。
// candidates は一覧に出すチャット（下書き・アーカイブ済みを除いたもの。ピン留めが先の並びのまま保つ）。accountTab の絞り込みは呼ぶ側で行う
export function customTabRooms<K extends string>(
  tab: Pick<CustomTab, "conditionSets">,
  candidates: readonly K[],
  emailsOf: (room: K) => readonly Email[],
  isShown: (e: Email) => boolean,
  defaultAccount: string,
  ownOf?: (e: Email) => OwnMatchContext,
): K[] {
  return candidates.filter(room => emailsOf(room).some(e => isShown(e) && emailMatchesTab(e, tab, defaultAccount, ownOf?.(e))));
}

// タブの条件に合うかを判定するために本文を取る必要があるメール（本文が要る条件のとき、本文を取っていない・画面に出すもの）。新しい順に limit 通まで
export function emailsNeedingBodyForTab(tab: Pick<CustomTab, "conditionSets">, emails: readonly Email[], isShown: (e: Email) => boolean, limit: number): Email[] {
  if (!tabNeedsContent(tab)) return [];
  return emails
    .filter(e => e.partial && !e.id.startsWith("fake-") && isShown(e))
    .sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0))
    .slice(0, limit);
}
