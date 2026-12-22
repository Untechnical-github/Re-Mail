// 設定は2種類ある。どちらもどの端末でも共通で、D1 に暗号化して保存する。
// - 共通設定（SYNCED_SETTING_TYPES）：どのアカウントでログインしても同じ。ログインしている全アカウントの
//   __GLOBAL_SETTINGS__ に同じものを書き、読むときは一番新しいもの（updatedAt）を使う。あとから足したアカウントにも写す
// - アカウント設定（ACCOUNT_SETTING_TYPES）：アカウントごと。そのアカウントの __ACCOUNT_SETTINGS__ に書く
// 新しい設定を足すときは、どちらかの一覧に名前と型を足す（一覧に無い名前の値は保存されずに捨てられる）。
// 画面の状態（開いているタブ・スクロール位置・開いているチャット）と下書きは設定ではないので、ここに入れず端末に置く
import { sanitizeCustomTabs, sanitizeHiddenTabs, type CustomTab, type HideableTab } from "./customTabs";
import { sanitizeUiPrefs, type UiPrefs } from "./uiPrefs";
import { isBoxDisplayMode, type BoxDisplayMode } from "./visibleBoxes";
import { isValidOwnAddress, normalizeAddress, MAX_RECEIVE_ONLY_ADDRESSES } from "./ownAddresses";

export type MailBodyMode = "show" | "excerpt" | "hidden";
export const MAIL_BODY_MODE_CHOICES: readonly { value: MailBodyMode; label: string }[] = [
  { value: "show", label: "表示" }, { value: "excerpt", label: "省略" }, { value: "hidden", label: "非表示" },
];
export function isMailBodyMode(v: unknown): v is MailBodyMode { return v === "show" || v === "excerpt" || v === "hidden"; }
// 設定から本文の見せ方を決める（mailBodyMode が無ければ以前の showMailBody：オフ→省略。どちらも無ければ表示）
export function mailBodyModeOf(s: { mailBodyMode?: unknown; showMailBody?: unknown } | undefined): MailBodyMode {
  if (isMailBodyMode(s?.mailBodyMode)) return s.mailBodyMode;
  return s?.showMailBody === false ? "excerpt" : "show";
}

// 検索結果をタップしたときの動き（"chat"=チャットに移動・"modal"=その場でメールのモーダルを開く・"chatModal"=チャットに移動してメールのモーダルも開く。既定は chat＝従来の動き）
export type SearchTapAction = "chat" | "modal" | "chatModal";
export const SEARCH_TAP_ACTION_CHOICES: readonly { value: SearchTapAction; label: string }[] = [
  { value: "chat", label: "チャットに移動" }, { value: "modal", label: "メールのモーダルを開く" }, { value: "chatModal", label: "チャットに移動してモーダルを開く" },
];
export function isSearchTapAction(v: unknown): v is SearchTapAction { return v === "chat" || v === "modal" || v === "chatModal"; }
export function searchTapActionOf(s: { searchTapAction?: unknown } | undefined): SearchTapAction {
  return isSearchTapAction(s?.searchTapAction) ? s.searchTapAction : "chat";
}

export const SYNCED_SETTING_TYPES = {
  // 場所のチェックボックス（受信箱〜ゴミ箱。inbox / archive / spam / trash / sent）は廃止した（表示中の場所は受信箱＋送信済みで固定。
  // app/lib/visibleBoxes.ts）。D1 に残っている値は読まずに捨て、次に保存したときに消える
  // 送信ボタン・アクションバーの文字／アイコンの切り替え（iconLabels）は 2026-12-14 に廃止した（常にアイコン）。D1 に残っている値は読まずに捨て、次に保存したときに消える
  // Re:Mail 独自の表示の設定（並び順・テーマ・文字サイズ・Enter で送信・起動時のタブ・アドレスのタブ・個人チャットに出す種類。app/lib/uiPrefs.ts）
  uiPrefs: "uiPrefs",
  // メールの見せ方・読み方（2026-12-17 にアカウント設定から共通設定へ移した。全アカウント共通）
  // メールの外部の画像を、押さずに毎回読み込むか
  alwaysLoadImages: "boolean",
  // 外部の画像を一切読み込まないか（オンなら alwaysLoadImages・「画像を表示」より優先。2026-12-19 追加。古い保存値には無く、無ければオフ）
  neverLoadImages: "boolean",
  // チャット／メールを開いたら既読にするか（既定はオフ）
  autoReadOnOpenChat: "boolean",
  autoReadOnOpenMail: "boolean",
  // Re:Mail の書きかけを Gmail の下書きに保存し、Gmail の下書きをチャットの入力欄に出すか（既定はオン。保存していない＝オン）
  gmailDraftSync: "boolean",
  // メールの本文の見せ方（"show"=表示・"excerpt"=省略・"hidden"=非表示。既定は表示）。省略は件名と抜粋だけ、非表示は件名だけで、どちらも本文はタップしたときに取る。
  // 以前の showMailBody（boolean。オン→表示、オフ→省略）は読むだけで、mailBodyMode が無いときに使う（mailBodyModeOf）
  mailBodyMode: "mailBodyMode",
  showMailBody: "boolean",
  searchTapAction: "searchTapAction",
  // 宛先の表示（送ったメールに人数、受け取ったメールに自分の欄。既定はオフ）。2026-12-22 から設定の「メールの表示」の「To/Cc/Bcc」で2つまとめて切り替える（lib/mailMeta.ts）
  showSentRecipients: "boolean",
  showReceivedRecipients: "boolean",
  // 「メールの表示」の「転送元」（転送メールに「〇〇から転送」を出す。既定はオフ。2026-12-22。lib/mailMeta.ts）
  showForwardChain: "boolean",
  // アーカイブ・迷惑メール・ゴミ箱のメールの見せ方（show／button〔既定〕／hidden。app/lib/visibleBoxes.ts）
  archiveDisplay: "boxDisplay",
  spamDisplay: "boxDisplay",
  trashDisplay: "boxDisplay",
  // アカウント・自分のアドレスの表示チェックボックス（accounts / ownAddresses）は廃止した（チャット一覧はアカウント＋自分のアドレスの
  // タブで分ける。app/lib/accountTabs.ts）。D1 に残っている値は読まずに捨て、次に保存したときに消える
  // 「タブを編集」で足した表示専用のタブ（条件と手で付けた名前（あれば）を持つ。app/lib/customTabs.ts）。どのアカウントでも同じ
  customTabs: "customTabs",
  // 非表示にした種類タブ（スター付き・重要。「タブを編集」。どのアカウントでも同じ）
  hiddenTabs: "hiddenTabs",
  // 送信取り消しの秒数（0＝オフ・既定。5〜30。app/lib/sendUndo.ts）。どのアカウントでも同じ
  sendUndoSeconds: "number",
  // 最後に保存した時刻（ミリ秒）。アカウントごとの写しのうち、どれが一番新しいかを決めるのに使う
  updatedAt: "number",
} as const;

// アカウント設定から共通設定へ移した項目（2026-12-17）。画面はこのまとまりで持つ
export const COMMON_MAIL_SETTING_KEYS = [
  "alwaysLoadImages", "neverLoadImages", "autoReadOnOpenChat", "autoReadOnOpenMail", "gmailDraftSync", "showMailBody", "mailBodyMode", "searchTapAction",
  "showSentRecipients", "showReceivedRecipients", "showForwardChain", "archiveDisplay", "spamDisplay", "trashDisplay",
] as const;
export type CommonMailSettings = {
  alwaysLoadImages?: boolean; neverLoadImages?: boolean; autoReadOnOpenChat?: boolean; autoReadOnOpenMail?: boolean; gmailDraftSync?: boolean; showMailBody?: boolean; mailBodyMode?: MailBodyMode; searchTapAction?: SearchTapAction;
  showSentRecipients?: boolean; showReceivedRecipients?: boolean; showForwardChain?: boolean;
  archiveDisplay?: BoxDisplayMode; spamDisplay?: BoxDisplayMode; trashDisplay?: BoxDisplayMode;
};

// 画面が持って保存する共通設定の名前（updatedAt は含めない）
export const COMMON_SETTING_KEYS = ["uiPrefs", "customTabs", "hiddenTabs", "sendUndoSeconds", ...COMMON_MAIL_SETTING_KEYS] as const;

// アカウント設定の一覧（アカウントごとに保存する）。メールの見せ方などは 2026-12-17 に共通設定へ移した
export const ACCOUNT_SETTING_TYPES = {
  // 受信専用アドレス（sendAs に無い、転送されてくる自分のアドレス）。小文字・重なりなし・ownAddresses.ts の上限まで。
  // 送受信から自動で見分けたもの（ownAddresses.ts の discoverOwnAddresses）が入る（手で登録する画面は 2026-12-17 に廃止。
  // 以前に手で足したものもそのまま残る）。手で外したアドレスの除外リスト（excludedOwnAddresses）も同日に廃止し、
  // 保存値が残っていても読まずに捨てる（次に保存したときに消える）
  receiveOnlyAddresses: "addressList",
} as const;
// 共通設定へ移す前のアカウント設定に残っている値（移行のために読むだけ。新しくは保存しない）
export type AccountSettings = { receiveOnlyAddresses?: string[] } & CommonMailSettings;

type SettingType = (typeof SYNCED_SETTING_TYPES)[keyof typeof SYNCED_SETTING_TYPES];
type ValueOf<T extends SettingType> = T extends "boolean" ? boolean : T extends "number" ? number : T extends "boxDisplay" ? BoxDisplayMode : T extends "mailBodyMode" ? MailBodyMode : T extends "searchTapAction" ? SearchTapAction : T extends "customTabs" ? CustomTab[] : T extends "hiddenTabs" ? HideableTab[] : T extends "uiPrefs" ? UiPrefs : never;
export type SyncedSettings = { -readonly [K in keyof typeof SYNCED_SETTING_TYPES]?: ValueOf<(typeof SYNCED_SETTING_TYPES)[K]> };

// 決まった名前・型の値だけを残す（それ以外は捨てる）
export function sanitizeSyncedSettings(value: unknown): SyncedSettings {
  const out: Record<string, unknown> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, type] of Object.entries(SYNCED_SETTING_TYPES)) {
    const v = (value as Record<string, unknown>)[key];
    if (type === "boolean" && typeof v === "boolean") out[key] = v;
    if (type === "number" && typeof v === "number" && Number.isFinite(v) && v >= 0) out[key] = v;
    if (type === "customTabs" && Array.isArray(v)) out[key] = sanitizeCustomTabs(v);
    if (type === "hiddenTabs" && Array.isArray(v)) out[key] = sanitizeHiddenTabs(v);
    if (type === "uiPrefs" && v && typeof v === "object") out[key] = sanitizeUiPrefs(v);
    if (type === "boxDisplay" && isBoxDisplayMode(v)) out[key] = v;
    if (type === "mailBodyMode" && isMailBodyMode(v)) out[key] = v;
    if (type === "searchTapAction" && isSearchTapAction(v)) out[key] = v;
  }
  return out as SyncedSettings;
}

// 2つの設定が同じかを比べるための文字列（名前の順番に左右されない）
export function syncedSettingsKey(s: SyncedSettings): string {
  const norm = (v: unknown): unknown => v && typeof v === "object" && !Array.isArray(v)
    ? Object.keys(v as Record<string, unknown>).sort().map(k => [k, norm((v as Record<string, unknown>)[k])])
    : v;
  return JSON.stringify(norm(s));
}

// 共通設定のうち、画面が持つ名前だけを取り出す（保存済みかどうかを比べるときに、updatedAt などで食い違わないように）
export function pickCommonSettings(s: SyncedSettings): SyncedSettings {
  const out: Record<string, unknown> = {};
  for (const k of COMMON_SETTING_KEYS) if (s[k] !== undefined) out[k] = s[k];
  return out as SyncedSettings;
}

// アカウント設定の、決まった名前・型の値だけを残す。共通設定へ移した項目も、移行のために読む
export function sanitizeAccountSettings(value: unknown): AccountSettings {
  const out: AccountSettings = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  const o = value as Record<string, unknown>;
  const addressList = (v: unknown, max: number): string[] | undefined => Array.isArray(v)
    ? [...new Set(v.slice(0, max * 2).filter((a): a is string => typeof a === "string" && isValidOwnAddress(a)).map(normalizeAddress))].slice(0, max)
    : undefined;
  const receiveOnly = addressList(o.receiveOnlyAddresses, MAX_RECEIVE_ONLY_ADDRESSES);
  if (receiveOnly) out.receiveOnlyAddresses = receiveOnly;
  // メッセージのピン留め（pinnedMessageIds。2026-12-20 02:01 に足し、同日 02:10 の本人指示で完全に廃止）は読まずに捨てる（次に保存したときに消える）
  for (const k of COMMON_MAIL_SETTING_KEYS) {
    const v = o[k];
    if (k === "archiveDisplay" || k === "spamDisplay" || k === "trashDisplay") { if (isBoxDisplayMode(v)) out[k] = v; }
    else if (k === "mailBodyMode") { if (isMailBodyMode(v)) out[k] = v; }
    else if (k === "searchTapAction") { if (isSearchTapAction(v)) out[k] = v; }
    else if (typeof v === "boolean") out[k] = v;
  }
  return out;
}

// アカウントごとの写しのうち一番新しい共通設定を選ぶ（updatedAt が無ければ 0 とみなし、同じならログインのセッションを持つアカウントの分）
export function newestCommonSettings(copies: { settings: SyncedSettings; preferred: boolean }[]): SyncedSettings {
  let best: { settings: SyncedSettings; at: number; preferred: boolean } | null = null;
  for (const c of copies) {
    const at = c.settings.updatedAt ?? 0;
    if (!best || at > best.at || (at === best.at && c.preferred && !best.preferred)) best = { settings: c.settings, at, preferred: c.preferred };
  }
  return best ? best.settings : {};
}

// 共通設定へ移した項目を、以前のアカウント設定から移行する分を返す（共通設定に既にある項目は上書きしない）。
// 複数アカウントで値が違う項目は、メインアカウント（order の先頭）の値を採用し、メインに無ければ order の順で最初に値があるアカウントの値を使う
export function commonMailSettingsToMigrate(common: SyncedSettings | null, accounts: Record<string, AccountSettings>, order: readonly string[]): CommonMailSettings {
  const out: CommonMailSettings = {};
  const keys = [...order, ...Object.keys(accounts).filter(a => !order.some(o => o.toLowerCase() === a.toLowerCase()))];
  const of = (a: string) => accounts[a] || Object.entries(accounts).find(([k]) => k.toLowerCase() === a.toLowerCase())?.[1];
  for (const k of COMMON_MAIL_SETTING_KEYS) {
    if (common && common[k] !== undefined) continue;
    for (const a of keys) {
      const v = of(a)?.[k];
      if (v !== undefined) { (out as Record<string, unknown>)[k] = v; break; }
    }
  }
  return out;
}

// 共通設定から、移した項目だけを取り出す
export function pickCommonMailSettings(s: SyncedSettings): CommonMailSettings {
  const out: Record<string, unknown> = {};
  for (const k of COMMON_MAIL_SETTING_KEYS) if (s[k] !== undefined) out[k] = s[k];
  return out as CommonMailSettings;
}
