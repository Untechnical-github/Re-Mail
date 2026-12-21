// 「タブを編集」で足す表示専用のタブ（README §14.3）。種類タブ（個人／グループ／スター付き）の右に並ぶ。
// 条件は検索の詳細条件と同じ（advancedConditions.ts。以前の Re:Mail 独自フィルターの条件。判定は messageMatchesFilter）。Gmail のフィルターとは別のもので、フィルター一覧には出ない。
// タブは見せるだけで、フィルターの実行（アーカイブ・スター付けなど）はしない。条件に合うメールを含むチャットを、そのタブにチャット行で出す。
// 保存は共通設定（syncedSettings.ts の customTabs。どのアカウントでも同じ。D1 に暗号化して保存）。名前は条件から自動で付けるが、
// 手で付けた名前（name）があればそちらを使い、条件を変えても上書きしない（2026-12-18 本人指示。空に戻せば自動生成に戻る）
import type { Email } from "../types/email";
import type { ConditionSet, OwnMatchContext } from "./filterMatch";
import { sanitizeAdvanced, cleanConditionSet, emailMatchesAdvanced, advancedNeedsContent, advancedSetLabel, type AdvancedSet } from "./advancedConditions";
import { isLabelTabValue } from "./labelTabs";
import { isContactTabValue } from "./contactTabs";

// 条件は検索の詳細条件と同じ（advancedConditions.ts の AdvancedCriteria）。場所（boxes）・受け取ったアドレス（ownAddresses）は条件セットごと（2026-12-15）。
// 読める以前の形：conditionSets だけ（〜2026-12-13）、条件セットの外の boxes / ownAddresses（2026-12-13〜12-15。sanitizeAdvanced が各セットへ引き継ぐ）。保存は新しい形
export type CustomTab = { id: string; conditionSets: AdvancedSet[]; name?: string };
export type TabConditions = Pick<CustomTab, "conditionSets" | "name">;

// タブの数・1つのタブの条件セットの数・語の数と長さの上限（壊れた・巨大な設定で画面が固まらないため）
export const MAX_CUSTOM_TABS = 8;
export const MAX_TAB_CONDITION_SETS = 10;
export const MAX_TAB_TEXT_RULES = 10;
export const MAX_TAB_KEYWORD_CHARS = 200;
// タブの名前の最大の長さ（自動生成は超えたら「…」で切る。手で付けた名前はこの長さまで保存する）
export const TAB_NAME_MAX_CHARS = 16;
export const CUSTOM_TAB_NAME_MAX_CHARS = 32;

// 手で付けた名前を整える（前後の空白を落とし、上限で切る。空なら undefined＝自動生成）
export function sanitizeCustomTabName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const name = v.trim().slice(0, CUSTOM_TAB_NAME_MAX_CHARS).trim();
  return name || undefined;
}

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

// ---- 条件の読み取り（D1 から読んだ値を、決まった形・上限に整える。条件セットは検索の詳細条件と共通：advancedConditions.ts） ----
export { sanitizeConditionSet } from "./advancedConditions";

// 共通設定から読んだ customTabs を整える。形の違うもの・IDの重なり・上限を超えたもの・条件の無いタブは捨てる
// ---- 検索と同じ条件の画面にしたため（2026-12-18）、画面に出ない条件は保存済みのタブから外す ----
// 読み替え（意味を変えない）：1つだけのテキスト条件→キーワード、添付ファイル名の語→キーワードの対象「添付ファイル名」（キーワードが空のとき）、
// 宛先の役割・添付の種類の単一選択→複数選択の1つ（添付の種類は添付「あり」も付ける）。
// 外すもの（画面に出ないので効かせ続けない）：カテゴリ・スター・重要マーク・グループ宛て・カレンダーの招待・相対の期間・差出人のドメイン、
// 2つ目以降のテキスト条件、キーワードと両立しない添付ファイル名の語。外した結果、条件の無くなったセットは消し、セットが無くなったタブも消す。
// 保存し直すまで D1 の中身はそのまま（読むたびに同じ結果になる）
export function readTabSet(s: AdvancedSet): AdvancedSet | null {
  const {
    textRules, attachmentName, attachmentType, recipientRole,
    category: _c, isStarred: _s, isImportant: _i, isGroup: _g, isCalendarInvite: _v, datePreset: _p, fromDomain: _d, // eslint-disable-line @typescript-eslint/no-unused-vars -- 画面に無い条件を外す
    ...rest
  } = s;
  const next: AdvancedSet = { ...rest };
  if (!next.keywordSearch) {
    const r = textRules?.[0];
    if (r?.field === "from") next.textRules = [r]; // 差出人はキーワードの対象にないので、条件のまま残す
    else if (r) next.keywordSearch = { keyword: r.keyword, targets: [r.field], mode: r.mode };
    else if (attachmentName) next.keywordSearch = { keyword: attachmentName, targets: ["attachmentName"], mode: "contains" };
  }
  if (recipientRole && !next.recipientRoles?.length) next.recipientRoles = [recipientRole];
  if (attachmentType && !next.attachmentTypes?.length) {
    next.attachmentTypes = [attachmentType];
    if (next.hasAttachment === undefined) next.hasAttachment = true;
  }
  return cleanConditionSet(next);
}

export function sanitizeCustomTabs(v: unknown): CustomTab[] {
  if (!Array.isArray(v)) return [];
  const out: CustomTab[] = [];
  const seen = new Set<string>();
  for (const raw of v.slice(0, MAX_CUSTOM_TABS * 2)) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== "string" || !TAB_ID_RE.test(o.id) || seen.has(o.id)) continue;
    const read = sanitizeAdvanced(o);
    const c = { conditionSets: read.conditionSets.map(readTabSet).filter((x): x is AdvancedSet => !!x) };
    if (c.conditionSets.length === 0) continue;
    seen.add(o.id);
    const name = sanitizeCustomTabName(o.name);
    out.push({ id: o.id, ...c, ...(name ? { name } : {}) });
    if (out.length >= MAX_CUSTOM_TABS) break;
  }
  return out;
}

// ---- 名前（手で付けた名前があればそれ。無ければ条件から自動で付ける。条件を変えれば変わる） ----
export function customTabName(tab: TabConditions): string {
  const manual = sanitizeCustomTabName(tab.name);
  if (manual) return manual;
  const labels = tab.conditionSets.map(advancedSetLabel).filter(Boolean);
  const name = labels.join(" / ") || "条件なし";
  return name.length > TAB_NAME_MAX_CHARS ? `${name.slice(0, TAB_NAME_MAX_CHARS - 1)}…` : name;
}

// ---- 追加・編集・削除（保存する配列を返す。上限を超える・条件が無いときは null） ----
// 以前の呼び方（条件セットの配列）も受け取る
const toConditions = (c: ConditionSet[] | TabConditions): TabConditions | null => {
  const x = sanitizeAdvanced(Array.isArray(c) ? { conditionSets: c } : c);
  if (x.conditionSets.length === 0) return null;
  const name = Array.isArray(c) ? undefined : sanitizeCustomTabName(c.name);
  return name ? { ...x, name } : x;
};
export function addCustomTab(tabs: readonly CustomTab[], conditions: ConditionSet[] | TabConditions, id: string = newTabId()): CustomTab[] | null {
  const c = toConditions(conditions);
  if (!c || tabs.length >= MAX_CUSTOM_TABS || tabs.some(t => t.id === id)) return null;
  return [...tabs, { id, ...c }];
}
export function updateCustomTab(tabs: readonly CustomTab[], id: string, conditions: ConditionSet[] | TabConditions): CustomTab[] | null {
  const c = toConditions(conditions);
  if (!c || !tabs.some(t => t.id === id)) return null;
  return tabs.map(t => (t.id === id ? { id, ...c } : t));
}
export function removeCustomTab(tabs: readonly CustomTab[], id: string): CustomTab[] {
  return tabs.filter(t => t.id !== id);
}

// 保存してある種類タブの値を、いまあるタブに照らして使える値にする（消したタブ・壊れた値・廃止したグループのタブはメインのタブ）。
// loaded が false（タブをまだ読んでいない）のときは、追加したタブの値をそのまま返す（読んだあとに消えていたら個人タブへ戻す）
export type ChatTabValue = "individual" | HideableTab | CustomTabValue;
export function resolveChatTab(saved: string | null | undefined, tabs: readonly CustomTab[], loaded: boolean, hidden: readonly HideableTab[] = []): ChatTabValue {
  // 非表示にした種類タブを選んでいたら個人タブ
  const hideable = (HIDEABLE_TABS as readonly string[]).includes(saved || "") || isLabelTabValue(saved) || isContactTabValue(saved) ? (saved as HideableTab) : null;
  if (hideable && hidden.includes(hideable)) return "individual";
  if (hideable) return hideable;
  const id = customTabIdOf(saved);
  if (id && (!loaded || tabs.some(t => t.id === id))) return customTabValue(id);
  return "individual";
}

// ---- スター付き・重要タブの非表示（「タブを編集」。共通設定 hiddenTabs。削除ではなく、戻せる） ----
export type BuiltinHideableTab = "archive" | "spam" | "trash" | "promotions" | "social" | "forums" | "updates" | "otp" | "starred" | "important" | "unread" | "draft";
// ラベルごとのタブ（label:<アカウント>:<ラベルID>）・コンタクトのラベルごとのタブ（contact:<アカウント>:<ラベルID>。contactTabs.ts）も同じく非表示にできる
export type HideableTab = BuiltinHideableTab | `label:${string}` | `contact:${string}`;
export const HIDEABLE_TABS: readonly BuiltinHideableTab[] = ["archive", "spam", "trash", "promotions", "social", "forums", "updates", "otp", "starred", "important", "unread", "draft"];
export const HIDEABLE_TAB_LABELS: Record<BuiltinHideableTab, string> = { archive: "アーカイブ", spam: "迷惑メール", trash: "ゴミ箱", promotions: "プロモーション", social: "ソーシャル", forums: "フォーラム", updates: "新着", otp: "OTP", starred: "スター付き", important: "重要", unread: "未読", draft: "下書き" };
export function sanitizeHiddenTabs(v: unknown): HideableTab[] {
  if (!Array.isArray(v)) return [];
  const builtin = HIDEABLE_TABS.filter(t => v.includes(t));
  const labels = [...new Set(v.filter((x): x is HideableTab => typeof x === "string" && isLabelTabValue(x)))].slice(0, 200);
  const contacts = [...new Set(v.filter((x): x is HideableTab => typeof x === "string" && isContactTabValue(x)))].slice(0, 200);
  return [...builtin, ...labels, ...contacts];
}
export function setTabHidden(hidden: readonly HideableTab[], tab: HideableTab, hide: boolean): HideableTab[] {
  const next = hide ? [...hidden.filter(t => t !== tab), tab] : hidden.filter(t => t !== tab);
  return sanitizeHiddenTabs(next);
}

// ---- 判定（フィルターと同じ messageMatchesFilter。タブは複数のアカウントにまたがるので、メール自身のアカウントのフィルターとして見る） ----
// 本文が要る条件（本文の語・転送・HTML・添付・返信）があるか。本文を取っていないメール（partial）は、本文が揃うまで判定しない（messageMatchesFilter が false を返す）
export function tabNeedsContent(tab: TabConditions): boolean {
  return advancedNeedsContent(tab);
}

export function emailMatchesTab(email: Email, tab: TabConditions, defaultAccount: string, own?: OwnMatchContext): boolean {
  return emailMatchesAdvanced(email, tab, defaultAccount, own);
}

// タブに出すチャット：条件に合うメール（shown：画面に出すメール＝表示中の場所のもの）を含むチャット。
// candidates は一覧に出すチャット（下書き・アーカイブ済みを除いたもの。ピン留めが先の並びのまま保つ）。accountTab の絞り込みは呼ぶ側で行う
export function customTabRooms<K extends string>(
  tab: TabConditions,
  candidates: readonly K[],
  emailsOf: (room: K) => readonly Email[],
  isShown: (e: Email) => boolean,
  defaultAccount: string,
  ownOf?: (e: Email) => OwnMatchContext,
): K[] {
  return candidates.filter(room => emailsOf(room).some(e => isShown(e) && emailMatchesTab(e, tab, defaultAccount, ownOf?.(e))));
}

// タブの条件に合うかを判定するために本文を取る必要があるメール（本文が要る条件のとき、本文を取っていない・画面に出すもの）。新しい順に limit 通まで
export function emailsNeedingBodyForTab(tab: TabConditions, emails: readonly Email[], isShown: (e: Email) => boolean, limit: number): Email[] {
  if (!tabNeedsContent(tab)) return [];
  return emails
    .filter(e => e.partial && !e.id.startsWith("fake-") && isShown(e))
    .sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0))
    .slice(0, limit);
}
