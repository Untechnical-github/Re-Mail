// Re:Mail 独自の表示の設定（共通設定 uiPrefs。どのアカウント・どの端末でも同じ。syncedSettings.ts。README §14.6）。
// 1つのオブジェクトにまとめて持ち、決まった名前・値だけを残す（知らない値は捨てて既定に戻す）
import type { Email } from "../types/email";
import { isTranslateLang } from "./translate";

export type ChatSort = "date" | "unread" | "starred" | "important" | "draft";
export type Theme = "dark" | "light" | "auto";
export type FontSize = "small" | "normal" | "large";
// 表示の言語（コード）。翻訳はまだ無いので選べるのは日本語だけ。翻訳を足すときは、型とLANGUAGE_CHOICESに足し、画面の文言を引く仕組みを入れる
// "system" は「デフォルト」＝システム（ブラウザ）の言語に合わせる。実際に使う言語は resolveLanguage で決める
export type Language = "system" | "ja";
export type ResolvedLanguage = Exclude<Language, "system">;
// 一覧の横スライドの動作（画面の名前は「ジェスチャー」）：上段のタブ＝アドレス（既定）／下段のタブ＝種類／ナビゲーションバー（新しいUIだけ）／チャットの操作／何もしない。
// 保存の名前は以前の「横スライドで動かすタブ」のまま（2026-12-19 本人指示で動作を選ぶ形に作り変え）
export type SwipeTabs = "address" | "kind" | "nav" | "chat" | "none";
// チャットの操作を選んだとき、チャットの行を右・左へスライドしたときの操作
export type ChatSwipeAction = "read" | "pin" | "archive" | "delete" | "none";
// メッセージ画面の横スライドの動作（設定のメッセージの「ジェスチャー」。2026-12-23 本人指示）：チャットを移動＝今までの動き（既定。画面の左端から一覧へ戻る・吹き出しの右スライドで返信）／
// メッセージを操作＝吹き出しを右・左へスライドして選んだ操作／何もしない
export type TalkSwipe = "chat" | "message" | "none";
// メッセージを操作を選んだとき、吹き出しを右・左へスライドしたときの操作（選択モードのアクションバーと同じ操作）
export type MsgSwipeAction = "forward" | "reply" | "read" | "star" | "important" | "labels" | "move" | "archive" | "delete" | "none";

export const CHAT_SORT_CHOICES: readonly { value: ChatSort; label: string }[] = [
  { value: "unread", label: "未読優先" },
  { value: "date", label: "日時優先" },
  { value: "starred", label: "スター優先" },
  { value: "important", label: "重要優先" },
  { value: "draft", label: "下書き優先" },
];
export const THEME_CHOICES: readonly { value: Theme; label: string }[] = [
  { value: "auto", label: "デフォルト" }, { value: "light", label: "ライト" }, { value: "dark", label: "ダーク" },
];
export const FONT_SIZE_CHOICES: readonly { value: FontSize; label: string }[] = [
  { value: "small", label: "小" }, { value: "normal", label: "標準" }, { value: "large", label: "大" },
];
export const LANGUAGE_CHOICES: readonly { value: Language; label: string }[] = [
  { value: "system", label: "デフォルト" }, { value: "ja", label: "日本語" },
];
export const DEFAULT_LANGUAGE: Language = "system";
// 画面の文言が揃っている言語。翻訳を足すときはここと Language 型に足す
const RESOLVED_LANGUAGES: readonly ResolvedLanguage[] = ["ja"];
const FALLBACK_LANGUAGE: ResolvedLanguage = "ja";
// 設定の言語から、実際に使う言語を決める。「デフォルト」（未設定も同じ）は、システムの言語の並び（navigator.languages）の先頭から、対応しているものを選び、無ければ日本語
export function resolveLanguage(pref: Language | undefined, systemLanguages: readonly string[] = []): ResolvedLanguage {
  if (pref && pref !== "system") return pref;
  for (const tag of systemLanguages.slice(0, 20)) {
    const primary = String(tag).toLowerCase().split("-")[0];
    const hit = RESOLVED_LANGUAGES.find((l) => l === primary);
    if (hit) return hit;
  }
  return FALLBACK_LANGUAGE;
}
export const SWIPE_TABS_CHOICES: readonly { value: SwipeTabs; label: string }[] = [
  { value: "address", label: "上段のタブバーを切り替える" }, { value: "kind", label: "下段のタブバーを切り替える" },
  { value: "nav", label: "ナビゲーションバーを切り替える" }, { value: "chat", label: "チャットの操作" }, { value: "none", label: "何もしない" },
];
export const CHAT_SWIPE_ACTION_CHOICES: readonly { value: ChatSwipeAction; label: string }[] = [
  { value: "read", label: "既読" }, { value: "pin", label: "ピン留め" }, { value: "archive", label: "アーカイブ" }, { value: "delete", label: "削除" }, { value: "none", label: "何もしない" },
];
// ホームの操作の既定（右へ＝アーカイブ、左へ＝アーカイブ）
export const DEFAULT_CHAT_SWIPE: { right: ChatSwipeAction; left: ChatSwipeAction } = { right: "archive", left: "archive" };
export const TALK_SWIPE_CHOICES: readonly { value: TalkSwipe; label: string }[] = [
  { value: "chat", label: "チャットを移動" }, { value: "message", label: "メッセージを操作" }, { value: "none", label: "何もしない" },
];
export const MSG_SWIPE_ACTION_CHOICES: readonly { value: MsgSwipeAction; label: string }[] = [
  { value: "forward", label: "転送" }, { value: "reply", label: "返信" }, { value: "read", label: "既読" }, { value: "star", label: "スター" },
  { value: "important", label: "重要" }, { value: "labels", label: "ラベル" }, { value: "move", label: "移動" }, { value: "archive", label: "アーカイブ" }, { value: "delete", label: "削除" }, { value: "none", label: "何もしない" },
];
// チャットの操作の既定（右へ＝何もしない、左へ＝返信）
export const DEFAULT_MSG_SWIPE: { right: MsgSwipeAction; left: MsgSwipeAction } = { right: "none", left: "reply" };
// 予定のカード（招待メール。README §13.20）の出し方：本文の下にカードそのものを出す／本文の下には入口だけを出し、タップするとカードを表示する。
// 以前の「非表示」（"hidden"）は 2026-12-31 本人指示で廃止。保存分は読むときに捨て、既定の「表示」になる
export type InviteCardMode = "direct" | "tap";
export const INVITE_CARD_CHOICES: readonly { value: InviteCardMode; label: string }[] = [
  { value: "direct", label: "表示" }, { value: "tap", label: "ボタンを押して表示" },
];
export const DEFAULT_INVITE_CARD: InviteCardMode = "direct";
// メッセージ画面の添付の画像・動画（本文中の埋め込み画像を含む）の出し方：その場で表示する／ほかの添付と同じ入口だけを出し、タップするとモーダルで表示する（2026-12-31 本人指示）
export type MediaMode = "direct" | "tap";
export const MEDIA_CHOICES: readonly { value: MediaMode; label: string }[] = INVITE_CARD_CHOICES;
export const DEFAULT_MEDIA: MediaMode = "direct";
// PC版（マウスのある画面）のスクロールバーを出すか（2026-01-01 本人指示）。スマホ版はこの値によらず出さない
export type ScrollbarMode = "show" | "hide";
export const SCROLLBAR_CHOICES: readonly { value: ScrollbarMode; label: string }[] = [
  { value: "show", label: "表示" }, { value: "hide", label: "非表示" },
];
export const DEFAULT_SCROLLBAR: ScrollbarMode = "show";
export type UiPrefs = {
  chatSort?: ChatSort;
  theme?: Theme;
  fontSize?: FontSize;
  // 表示の言語（既定は「デフォルト」＝システムの言語。2026-12-21。翻訳は未実装で、今は保存だけ）
  language?: Language;
  // Enter で送る（Shift+Enter で改行）。既定はオフ（Enter は改行）
  enterToSend?: boolean;
  // 本文のリンクのプレビューを出す（サーバーがリンク先に接続する）。既定はオフ（オフのときは一切つながない）
  linkPreview?: boolean;
  // メールの翻訳（translate.ts。2026-12-31 本人指示）：自動で翻訳／ボタンを押して翻訳。無い＝オフ（既定。オフのときは一切つながない）。
  // translateLang は翻訳先（Azure の言語コード）。無い＝デフォルト（端末の言語）
  translate?: "auto" | "button";
  translateLang?: string;
  inviteCard?: InviteCardMode;
  media?: MediaMode;
  scrollbar?: ScrollbarMode;
  swipeTabs?: SwipeTabs;
  swipeChatRight?: ChatSwipeAction;
  swipeChatLeft?: ChatSwipeAction;
  // メッセージ画面の横スライドの動作と、メッセージを操作のときの右・左へスライドの操作（2026-12-23）
  talkSwipe?: TalkSwipe;
  swipeMsgRight?: MsgSwipeAction;
  swipeMsgLeft?: MsgSwipeAction;
  // チャット一覧の上のアドレスのタブの並び（タブのキー。無いものは後ろに元の順で）・隠すタブ
  accountTabOrder?: string[];
  hiddenAccountTabs?: string[];
  // 種類のタブの並び（タブのキー。無いものは後ろに元の順で。2026-12-18 ドラッグで入れ替え）
  kindTabOrder?: string[];
  // 差出人の選択に出さないアドレス（「アカウント アドレス」のキー。共通設定。2026-12-17）
  hiddenSenderAddresses?: string[];
  // メッセージ画面の上の帯（talkBands.ts。2026-12-20）：スターは既定で表示（false で隠す）、重要・ラベルは既定で出さない。
  // hideBandsOnScroll は、スクロールしたときに帯をまとめて隠す（既定オフ）
  starBand?: boolean;
  importantBand?: boolean;
  labelBand?: boolean;
  // ラベルの固定バーに出さないラベル（labelTabs.ts の labelTabValue。設定のラベルごとのトグル。2026-12-22 本人指示。無いラベルは出す）
  hiddenBandLabels?: string[];
  // メインに出さない種類（「メインでも表示」をオフにしたタブのキー。下段のタブのキーと同じ。既定は空＝すべて出す。2027-01-01）
  hiddenFromMain?: string[];
  hideBandsOnScroll?: boolean;
  // メッセージ画面の入力欄もスクロールで隠す（talkBands.ts の talkScrollHideOf。2026-12-21。既定オフ）。
  // ヘッダーの hideTalkHeaderOnScroll は 2026-12-22 に「共通」の「ヘッダー」（scrollHide.ts の homeHeader）へまとめて廃止し、残っていても読まずに捨てる
  hideComposerOnScroll?: boolean;
  // 未読の数（2026-12-21。どちらも Gmail と既読を同期しているときだけ出す。readSync.ts）：チャットの行のバッジは既定で表示（false で隠す）、
  // ナビゲーションバーのホームは既定で出さない
  chatUnreadCount?: boolean;
  navUnreadCount?: boolean;
  // ナビゲーションバー（スマホ）の見た目（2026-12-23 本人指示）：既定は true＝リキッドグラスの浮いたバー、false＝Xのような下端に貼り付いた横いっぱいのバー
  navGlass?: boolean;
  // ラジオボタンとチェックボックスの印を表示するか（2026-12-23 本人指示）。既定は true（未保存＝オン）。false のときの画面は未定で、いまは値を保存するだけ
  showChoiceMarks?: boolean;
  // チャットの行の「下書きが○件あります」（2026-12-22。Gmail の下書きと同期しているときだけ出す。gmailDrafts.ts の showsChatDraftCount）。既定は出さない
  chatDraftCount?: boolean;
  // 未読のチャットの見せ方（2026-12-21。Gmail と既読を同期しているときだけ選べる）：太字は既定で有効（false で太字にしない）、アクセントの枠は既定で無効
  unreadBold?: boolean;
  unreadAccent?: boolean;
  // メッセージ画面の未読メールの見せ方（2026-12-22。ホームの unreadBold / unreadAccent とは別。同期の有無に関わらず効く）：太字は既定で有効（false で太字にしない）、アクセントの枠は既定で無効
  talkUnreadBold?: boolean;
  talkUnreadAccent?: boolean;
  // 返信チップ・転送チップに出す項目（設定の「メールの表示」。2026-12-31 本人指示。lib/mailChip.ts）。既定はすべて表示（false で出さない）
  chipFrom?: boolean;
  chipDate?: boolean;
  chipTo?: boolean;
  chipSubject?: boolean;
};

const LIST_MAX = 64;
const KEY_MAX = 512;
const pick = <T extends string>(v: unknown, choices: readonly { value: T }[]): T | undefined =>
  choices.some(c => c.value === v) ? (v as T) : undefined;
const strList = (v: unknown, test: (s: string) => boolean = () => true, max = LIST_MAX): string[] | undefined =>
  Array.isArray(v) ? [...new Set(v.slice(0, max * 2).filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= KEY_MAX && test(s)))].slice(0, max) : undefined;
// 差出人の非表示のキー（アカウントとアドレスを空白でつないだもの。どちらも小文字のメールアドレス）
const SENDER_KEY_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+ [^\s@]+@[^\s@]+\.[^\s@]+$/;
// 以前の "group"（グループチャットのタブ。2026-12-20 に廃止）は読まずに捨てる
const KIND_TAB_KEYS = ["archive", "spam", "trash", "promotions", "social", "forums", "updates", "otp", "starred", "important", "unread", "unreplied", "draft"] as const;
const isHideKey = (s: string) => (KIND_TAB_KEYS as readonly string[]).includes(s) || /^custom:[a-z0-9]{4,24}$/.test(s) || /^label:[^:]+:Label_[0-9]{1,20}$/.test(s) || /^contact:[^:]+:[A-Za-z0-9_-]{1,64}$/.test(s);
// 種類のタブのキー（メイン・非表示にできる種類・追加したタブ・ラベルごとのタブ・コンタクトのラベルごとのタブ）
const isKindTabKey = (s: string) => s === "individual" || isHideKey(s);

export function sanitizeUiPrefs(v: unknown): UiPrefs {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const out: UiPrefs = {};
  const chatSort = pick(o.chatSort, CHAT_SORT_CHOICES); if (chatSort) out.chatSort = chatSort;
  const theme = pick(o.theme, THEME_CHOICES); if (theme) out.theme = theme;
  const fontSize = pick(o.fontSize, FONT_SIZE_CHOICES); if (fontSize) out.fontSize = fontSize;
  const language = pick(o.language, LANGUAGE_CHOICES); if (language) out.language = language;
  if (typeof o.enterToSend === "boolean") out.enterToSend = o.enterToSend;
  if (typeof o.linkPreview === "boolean") out.linkPreview = o.linkPreview;
  if (o.translate === "auto" || o.translate === "button") out.translate = o.translate;
  if (isTranslateLang(o.translateLang)) out.translateLang = o.translateLang;
  for (const k of ["starBand", "importantBand", "labelBand", "hideBandsOnScroll", "hideComposerOnScroll", "chatUnreadCount", "navUnreadCount", "navGlass", "showChoiceMarks", "chatDraftCount", "unreadBold", "unreadAccent", "talkUnreadBold", "talkUnreadAccent", "chipFrom", "chipDate", "chipTo", "chipSubject"] as const) if (typeof o[k] === "boolean") out[k] = o[k];
  // 起動時に開くタブ（startupTab）は 2026-12-22 本人指示で廃止。残っていても捨てる（いつも前回のタブで開く）
  const inviteCard = pick(o.inviteCard, INVITE_CARD_CHOICES); if (inviteCard) out.inviteCard = inviteCard;
  const media = pick(o.media, MEDIA_CHOICES); if (media) out.media = media;
  const scrollbar = pick(o.scrollbar, SCROLLBAR_CHOICES); if (scrollbar) out.scrollbar = scrollbar;
  const swipeTabs = pick(o.swipeTabs, SWIPE_TABS_CHOICES); if (swipeTabs) out.swipeTabs = swipeTabs;
  const swipeRight = pick(o.swipeChatRight, CHAT_SWIPE_ACTION_CHOICES); if (swipeRight) out.swipeChatRight = swipeRight;
  const swipeLeft = pick(o.swipeChatLeft, CHAT_SWIPE_ACTION_CHOICES); if (swipeLeft) out.swipeChatLeft = swipeLeft;
  const talkSwipe = pick(o.talkSwipe, TALK_SWIPE_CHOICES); if (talkSwipe) out.talkSwipe = talkSwipe;
  const msgRight = pick(o.swipeMsgRight, MSG_SWIPE_ACTION_CHOICES); if (msgRight) out.swipeMsgRight = msgRight;
  const msgLeft = pick(o.swipeMsgLeft, MSG_SWIPE_ACTION_CHOICES); if (msgLeft) out.swipeMsgLeft = msgLeft;
  // アドレスのタブは自動の見分けで1アカウント100件まで増えるので、並び・非表示も256件まで持つ
  const order = strList(o.accountTabOrder, () => true, 256); if (order) out.accountTabOrder = order;
  const hidden = strList(o.hiddenAccountTabs, () => true, 256); if (hidden) out.hiddenAccountTabs = hidden;
  const kindOrder = strList(o.kindTabOrder, isKindTabKey, 256); if (kindOrder) out.kindTabOrder = kindOrder;
  const hiddenBandLabels = strList(o.hiddenBandLabels, s => /^label:[^:]+:Label_[0-9]{1,20}$/.test(s), 256); if (hiddenBandLabels) out.hiddenBandLabels = hiddenBandLabels;
  const hiddenSenders = strList(o.hiddenSenderAddresses, s => SENDER_KEY_RE.test(s), 256); if (hiddenSenders) out.hiddenSenderAddresses = [...new Set(hiddenSenders.map(s => s.toLowerCase()))];
  // 以前の hideFromPersonal（個人チャットに表示）は 2026-12-18 に廃止。読まずに捨て、次回保存で消える（2027-01-01 に hiddenFromMain「メインでも表示」として作り直した。キーは別）
  const hiddenFromMain = strList(o.hiddenFromMain, isHideKey, 256); if (hiddenFromMain) out.hiddenFromMain = hiddenFromMain;
  return out;
}

// ---- メインに出さないチャット（hiddenFromMain） ----
// アーカイブ・迷惑メール・ゴミ箱は場所別表示設定で決まるので、hiddenFromMain に値があっても効かせない（トグルも出さない。2027-01-01）
export const PLACE_TAB_KEYS: readonly string[] = ["archive", "spam", "trash"];
// メインのチャットのうち、表示中のメールがすべて「出さない種類」に当たるチャットは、メインに出さない（その種類のタブには出る）。
// 1通でも当たらないメールがあれば出す。メールの無い（下書きだけの）チャットは、メール単位の種類では隠さない
export function roomHiddenFromMain<E>(emails: readonly E[], kinds: readonly string[], matches: (kind: string, e: E) => boolean): boolean {
  if (kinds.length === 0 || emails.length === 0) return false;
  return emails.every(e => kinds.some(k => matches(k, e)));
}

// ---- チャット一覧の並び ----
// ピン留め・作成直後の下書きの扱いは呼ぶ側のまま（ここは、その次に比べる順だけ）。同じ組の中は新しい順
export type SortFacts = { unread: boolean; starred: boolean; important: boolean; draft: boolean; latest: number };
export function compareBySort(sort: ChatSort, a: SortFacts, b: SortFacts): number {
  const flag = sort === "unread" ? "unread" : sort === "starred" ? "starred" : sort === "important" ? "important" : sort === "draft" ? "draft" : null;
  if (flag && a[flag] !== b[flag]) return a[flag] ? -1 : 1;
  return (b.latest || 0) - (a.latest || 0);
}
// チャットのメール（表示中のもの）から並びに使う印を取る
// draft は、そのチャットに下書きがあるか（呼ぶ側が既存の draftChats から渡す）
export function sortFactsOf(emails: readonly Pick<Email, "labelIds" | "date">[], draft = false): SortFacts {
  let unread = false, starred = false, important = false;
  const live = emails.filter(e => !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM"));
  for (const e of live) {
    const l = e.labelIds || [];
    if (l.includes("UNREAD")) unread = true;
    if (l.includes("STARRED")) starred = true;
    if (l.includes("IMPORTANT")) important = true;
  }
  const t = emails[0] ? new Date(emails[0].date).getTime() : 0;
  return { unread, starred, important, draft, latest: Number.isFinite(t) ? t : 0 };
}

// ---- タブの並び・非表示（アドレスのタブ・種類のタブで共通） ----
// 保存した並び（キー）の順に並べ、保存に無いタブは元の順で後ろに足す
export function orderByKeys<T>(items: readonly T[], keyOf: (item: T) => string, order: readonly string[] = []): T[] {
  const rank = new Map(order.map((k, i) => [k, i]));
  return items.map((t, i) => ({ t, i })).sort((x, y) => {
    const rx = rank.get(keyOf(x.t)), ry = rank.get(keyOf(y.t));
    if (rx !== undefined && ry !== undefined) return rx - ry;
    if (rx !== undefined) return -1;
    if (ry !== undefined) return 1;
    return x.i - y.i;
  }).map(x => x.t);
}
// アドレスのタブ：並びに加え、隠すタブは除く（全部隠れるなら隠さない）
export function orderAccountTabs<T extends { key: string }>(tabs: readonly T[], order: readonly string[] = [], hidden: readonly string[] = []): T[] {
  const sorted = orderByKeys(tabs, t => t.key, order);
  const shown = sorted.filter(t => !hidden.includes(t.key));
  return shown.length > 0 ? shown : sorted;
}
// ドラッグで from の項目を to の位置へ移した並び（キーの一覧。範囲外・同じ位置ならそのまま）
export function reorderKeys(keys: readonly string[], from: number, to: number): string[] {
  if (from < 0 || from >= keys.length || to < 0 || to >= keys.length || from === to) return [...keys];
  const next = [...keys];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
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
  if (theme === "dark") return "dark";
  return prefersLight ? "light" : "dark";
}
// 次に開いたとき、D1 から読む前に一瞬いつもと違う見た目にならないよう、この端末にも写しを置く（ログアウトで消える。deviceData.ts）
export const THEME_STORAGE_KEY = "remail_theme";
export const FONT_SIZE_STORAGE_KEY = "remail_font_size";

// ---- 一覧の横スライドの動作 ----
// 今の画面の形で効く動作。ナビゲーションバーはもともとのUIに無いので、そこでは何もしない（画面の形は端末ごと、この設定は共通のため）
export function effectiveSwipeMode(mode: SwipeTabs | undefined, newUi: boolean): SwipeTabs {
  const m = mode ?? "address";
  return m === "nav" && !newUi ? "none" : m;
}
