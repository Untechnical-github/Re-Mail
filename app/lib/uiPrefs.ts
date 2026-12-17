// Re:Mail 独自の表示の設定（共通設定 uiPrefs。どのアカウント・どの端末でも同じ。syncedSettings.ts。README §14.6）。
// 1つのオブジェクトにまとめて持ち、決まった名前・値だけを残す（知らない値は捨てて既定に戻す）
import type { Email } from "../types/email";

export type ChatSort = "date" | "unread" | "starred" | "important";
export type Theme = "dark" | "light" | "auto";
export type FontSize = "small" | "normal" | "large";
export type StartupTab = "all" | "last" | "main";
// 一覧の横スライドで動かすタブ：アドレスタブ（既定）／種類タブ／どちらも動かさない
export type SwipeTabs = "address" | "kind" | "none";

export const CHAT_SORT_CHOICES: readonly { value: ChatSort; label: string }[] = [
  { value: "unread", label: "未読優先" },
  { value: "date", label: "日時優先" },
  { value: "starred", label: "スター付き優先" },
  { value: "important", label: "重要ラベル優先" },
];
export const THEME_CHOICES: readonly { value: Theme; label: string }[] = [
  { value: "light", label: "ライト" }, { value: "dark", label: "ダーク" }, { value: "auto", label: "自動" },
];
export const FONT_SIZE_CHOICES: readonly { value: FontSize; label: string }[] = [
  { value: "small", label: "小" }, { value: "normal", label: "標準" }, { value: "large", label: "大" },
];
export const STARTUP_TAB_CHOICES: readonly { value: StartupTab; label: string }[] = [
  { value: "all", label: "すべて" }, { value: "last", label: "前回のタブ" }, { value: "main", label: "メインのアドレス" },
];
export const SWIPE_TABS_CHOICES: readonly { value: SwipeTabs; label: string }[] = [
  { value: "address", label: "アドレスタブ" }, { value: "kind", label: "種類タブ" }, { value: "none", label: "どちらも動かさない" },
];
// アカウントの色（チャット一覧のアドレスのタブの印）。決まった色だけ選べる
export const ACCOUNT_COLORS = ["#5865F2", "#3BA55D", "#FEE75C", "#ED4245", "#EB459E", "#F0B232", "#00A8FC", "#9B84EE"] as const;

export type UiPrefs = {
  chatSort?: ChatSort;
  theme?: Theme;
  fontSize?: FontSize;
  // Enter で送る（Shift+Enter で改行）。既定はオフ（Enter は改行）
  enterToSend?: boolean;
  // 本文のリンクのプレビューを出す（サーバーがリンク先に接続する）。既定はオフ（オフのときは一切つながない）
  linkPreview?: boolean;
  startupTab?: StartupTab;
  swipeTabs?: SwipeTabs;
  // チャット一覧の上のアドレスのタブの並び（タブのキー。無いものは後ろに元の順で）・隠すタブ
  accountTabOrder?: string[];
  hiddenAccountTabs?: string[];
  // アカウント（主アドレス・小文字）→ 色
  accountColors?: Record<string, string>;
  // 個人チャットに出さない種類（"group" / "promotions" / "social" / "forums" / "updates" / "otp" / "starred" / "important" / "custom:<id>"）
  hideFromPersonal?: string[];
};

const LIST_MAX = 64;
const KEY_MAX = 400;
const pick = <T extends string>(v: unknown, choices: readonly { value: T }[]): T | undefined =>
  choices.some(c => c.value === v) ? (v as T) : undefined;
const strList = (v: unknown, test: (s: string) => boolean = () => true): string[] | undefined =>
  Array.isArray(v) ? [...new Set(v.slice(0, LIST_MAX * 2).filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= KEY_MAX && test(s)))].slice(0, LIST_MAX) : undefined;
export const PERSONAL_HIDEABLE = ["group", "archive", "spam", "trash", "promotions", "social", "forums", "updates", "otp", "starred", "important"] as const;
const isHideKey = (s: string) => (PERSONAL_HIDEABLE as readonly string[]).includes(s) || /^custom:[a-z0-9]{4,24}$/.test(s) || /^label:[^:]+:Label_[0-9]{1,20}$/.test(s);

export function sanitizeUiPrefs(v: unknown): UiPrefs {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const out: UiPrefs = {};
  const chatSort = pick(o.chatSort, CHAT_SORT_CHOICES); if (chatSort) out.chatSort = chatSort;
  const theme = pick(o.theme, THEME_CHOICES); if (theme) out.theme = theme;
  const fontSize = pick(o.fontSize, FONT_SIZE_CHOICES); if (fontSize) out.fontSize = fontSize;
  if (typeof o.enterToSend === "boolean") out.enterToSend = o.enterToSend;
  if (typeof o.linkPreview === "boolean") out.linkPreview = o.linkPreview;
  const startupTab = pick(o.startupTab, STARTUP_TAB_CHOICES); if (startupTab) out.startupTab = startupTab;
  const swipeTabs = pick(o.swipeTabs, SWIPE_TABS_CHOICES); if (swipeTabs) out.swipeTabs = swipeTabs;
  const order = strList(o.accountTabOrder); if (order) out.accountTabOrder = order;
  const hidden = strList(o.hiddenAccountTabs); if (hidden) out.hiddenAccountTabs = hidden;
  const hide = strList(o.hideFromPersonal, isHideKey); if (hide) out.hideFromPersonal = hide;
  if (o.accountColors && typeof o.accountColors === "object" && !Array.isArray(o.accountColors)) {
    const colors: Record<string, string> = {};
    for (const [k, c] of Object.entries(o.accountColors as Record<string, unknown>).slice(0, LIST_MAX)) {
      if (k.length <= KEY_MAX && typeof c === "string" && (ACCOUNT_COLORS as readonly string[]).includes(c)) colors[k.toLowerCase()] = c;
    }
    out.accountColors = colors;
  }
  return out;
}

// ---- チャット一覧の並び ----
// ピン留め・作成直後の下書きの扱いは呼ぶ側のまま（ここは、その次に比べる順だけ）。同じ組の中は新しい順
export type SortFacts = { unread: boolean; starred: boolean; important: boolean; latest: number };
export function compareBySort(sort: ChatSort, a: SortFacts, b: SortFacts): number {
  const flag = sort === "unread" ? "unread" : sort === "starred" ? "starred" : sort === "important" ? "important" : null;
  if (flag && a[flag] !== b[flag]) return a[flag] ? -1 : 1;
  return (b.latest || 0) - (a.latest || 0);
}
// チャットのメール（表示中のもの）から並びに使う印を取る
export function sortFactsOf(emails: readonly Pick<Email, "labelIds" | "date">[]): SortFacts {
  let unread = false, starred = false, important = false;
  const live = emails.filter(e => !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM"));
  for (const e of live) {
    const l = e.labelIds || [];
    if (l.includes("UNREAD")) unread = true;
    if (l.includes("STARRED")) starred = true;
    if (l.includes("IMPORTANT")) important = true;
  }
  const t = emails[0] ? new Date(emails[0].date).getTime() : 0;
  return { unread, starred, important, latest: Number.isFinite(t) ? t : 0 };
}

// ---- アドレスのタブの並び・非表示 ----
// 保存した並び（キー）の順に並べ、保存に無いタブは元の順で後ろに足す。隠すタブは除く（全部隠れるなら隠さない）
export function orderAccountTabs<T extends { key: string }>(tabs: readonly T[], order: readonly string[] = [], hidden: readonly string[] = []): T[] {
  const rank = new Map(order.map((k, i) => [k, i]));
  const sorted = tabs.map((t, i) => ({ t, i })).sort((x, y) => {
    const rx = rank.get(x.t.key), ry = rank.get(y.t.key);
    if (rx !== undefined && ry !== undefined) return rx - ry;
    if (rx !== undefined) return -1;
    if (ry !== undefined) return 1;
    return x.i - y.i;
  }).map(x => x.t);
  const shown = sorted.filter(t => !hidden.includes(t.key));
  return shown.length > 0 ? shown : sorted;
}
// 1つ上・下に動かした並び（今の見えている並びをもとに、全部のキーを保存する）
export function moveTabKey(keys: readonly string[], key: string, dir: -1 | 1): string[] {
  const i = keys.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= keys.length) return [...keys];
  const next = [...keys];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// ---- テーマ・文字サイズ（<html> の data-theme と文字の大きさ。色の置き換えは globals.css） ----
export const FONT_SIZE_PX: Record<FontSize, number> = { small: 14, normal: 16, large: 18 };
export function resolveTheme(theme: Theme | undefined, prefersLight: boolean): "light" | "dark" {
  if (theme === "light") return "light";
  if (theme === "auto") return prefersLight ? "light" : "dark";
  return "dark";
}
// 次に開いたとき、D1 から読む前に一瞬いつもと違う見た目にならないよう、この端末にも写しを置く（ログアウトで消える。deviceData.ts）
export const THEME_STORAGE_KEY = "remail_theme";
export const FONT_SIZE_STORAGE_KEY = "remail_font_size";

// ---- 個人チャットに出さない種類（hideFromPersonal） ----
// 個人チャットのうち、表示中のメールがすべて「出さない種類」に当たるチャットは、個人チャットのタブに出さない（その種類のタブには出る）。
// 1通でも当たらないメール（グループ全員あてではないメールなど）があれば出す。メールの無い（下書きだけの）チャットは出す
export function roomHiddenFromPersonal<E>(emails: readonly E[], kinds: readonly string[], matches: (kind: string, e: E) => boolean): boolean {
  if (kinds.length === 0 || emails.length === 0) return false;
  return emails.every(e => kinds.some(k => matches(k, e)));
}

// ---- 起動時のタブ ----
// 起動のあと、まだタブを選んでいないあいだに使うタブの値（accountTabs.ts の resolveAccountTab に渡す）。
// 「前回のタブ」（既定）はこの端末に保存したタブ、「すべて」は "all"、「メインのアドレス」はログインのアカウントの主アドレスのタブ
export function startupAccountTab(startup: StartupTab | undefined, saved: string, mainAccount: string, userChose: boolean): string {
  if (userChose || !startup || startup === "last") return saved;
  if (startup === "all") return "all";
  const main = mainAccount.trim().toLowerCase();
  return main ? `${main} ${main}` : saved;
}
