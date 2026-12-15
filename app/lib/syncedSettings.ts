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

export const SYNCED_SETTING_TYPES = {
  // 場所のチェックボックス（受信箱〜ゴミ箱。inbox / archive / spam / trash / sent）は廃止した（表示中の場所は受信箱＋送信済みで固定。
  // app/lib/visibleBoxes.ts）。D1 に残っている値は読まずに捨て、次に保存したときに消える
  // 送信ボタン・アクションバーの文字／アイコンの切り替え（iconLabels）は 2026-12-14 に廃止した（常にアイコン）。D1 に残っている値は読まずに捨て、次に保存したときに消える
  // Re:Mail 独自の表示の設定（並び順・テーマ・文字サイズ・Enter で送信・起動時のタブ・アドレスのタブ・アカウントの色・個人チャットに出す種類。app/lib/uiPrefs.ts）
  uiPrefs: "uiPrefs",
  // 以前は共通設定だった宛先の表示（今はアカウント設定）。読むだけで、アカウント設定に写すのに使う（新しくは保存しない）
  showSentRecipients: "boolean",
  showReceivedRecipients: "boolean",
  // アカウント・自分のアドレスの表示チェックボックス（accounts / ownAddresses）は廃止した（チャット一覧はアカウント＋自分のアドレスの
  // タブで分ける。app/lib/accountTabs.ts）。D1 に残っている値は読まずに捨て、次に保存したときに消える
  // 「タブを編集」で足した表示専用のタブ（条件だけを持つ。名前は条件から自動で付ける。app/lib/customTabs.ts）。どのアカウントでも同じ
  customTabs: "customTabs",
  // 非表示にした種類タブ（スター付き・重要。「タブを編集」。どのアカウントでも同じ）
  hiddenTabs: "hiddenTabs",
  // 送信取り消しの秒数（0＝オフ・既定。5〜30。app/lib/sendUndo.ts）。どのアカウントでも同じ
  sendUndoSeconds: "number",
  // 最後に保存した時刻（ミリ秒）。アカウントごとの写しのうち、どれが一番新しいかを決めるのに使う
  updatedAt: "number",
} as const;

// 画面が持って保存する共通設定の名前（updatedAt は含めない）
export const COMMON_SETTING_KEYS = ["uiPrefs", "customTabs", "hiddenTabs", "sendUndoSeconds"] as const;

// アカウント設定の一覧（アカウントごとに保存する）
export const ACCOUNT_SETTING_TYPES = {
  // メールの外部の画像を、押さずに毎回読み込むか
  alwaysLoadImages: "boolean",
  // チャットを開いたら、そのチャットに表示されているメールを既読にするか（既定はオフ）
  autoReadOnOpenChat: "boolean",
  // メールを開いたら（詳細を表示したら）、そのメールを既読にするか（既定はオフ）
  autoReadOnOpenMail: "boolean",
  // Re:Mail の書きかけを Gmail の下書きに保存し、Gmail の下書きをチャットの入力欄に出すか（既定はオン。保存していない＝オン）
  gmailDraftSync: "boolean",
  // 送ったメールの時間の横に「To 1・Cc 2・Bcc 1」を出すか（既定はオフ）
  showSentRecipients: "boolean",
  // 受け取ったメールの時間の横に、自分がどの欄（To / Cc）で受け取ったかを出すか（既定はオフ）
  showReceivedRecipients: "boolean",
  // 受信専用アドレス（sendAs に無い、転送されてくる自分のアドレス）。小文字・重なりなし・ownAddresses.ts の上限まで
  receiveOnlyAddresses: "addressList",
  // アーカイブ・迷惑メール・ゴミ箱のメールの見せ方（show＝普通に表示／button＝ボタン読み込み〔既定〕／hidden＝完全に非表示。app/lib/visibleBoxes.ts）
  archiveDisplay: "boxDisplay",
  spamDisplay: "boxDisplay",
  trashDisplay: "boxDisplay",
} as const;
type AccountValueOf<T> = T extends "addressList" ? string[] : T extends "boxDisplay" ? BoxDisplayMode : boolean;
export type AccountSettings = { -readonly [K in keyof typeof ACCOUNT_SETTING_TYPES]?: AccountValueOf<(typeof ACCOUNT_SETTING_TYPES)[K]> };

type SettingType = (typeof SYNCED_SETTING_TYPES)[keyof typeof SYNCED_SETTING_TYPES];
type ValueOf<T extends SettingType> = T extends "boolean" ? boolean : T extends "number" ? number : T extends "customTabs" ? CustomTab[] : T extends "hiddenTabs" ? HideableTab[] : T extends "uiPrefs" ? UiPrefs : never;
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

// アカウント設定の、決まった名前・型の値だけを残す
export function sanitizeAccountSettings(value: unknown): AccountSettings {
  const out: AccountSettings = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const key of Object.keys(ACCOUNT_SETTING_TYPES) as (keyof typeof ACCOUNT_SETTING_TYPES)[]) {
    const v = (value as Record<string, unknown>)[key];
    if (ACCOUNT_SETTING_TYPES[key] === "addressList") {
      if (Array.isArray(v)) {
        const list = [...new Set(v.slice(0, MAX_RECEIVE_ONLY_ADDRESSES * 2).filter((a): a is string => typeof a === "string" && isValidOwnAddress(a)).map(normalizeAddress))];
        (out as Record<string, unknown>)[key] = list.slice(0, MAX_RECEIVE_ONLY_ADDRESSES);
      }
    } else if (ACCOUNT_SETTING_TYPES[key] === "boxDisplay") {
      if (isBoxDisplayMode(v)) (out as Record<string, unknown>)[key] = v;
    } else if (typeof v === "boolean") (out as Record<string, unknown>)[key] = v;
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

// 以前の共通設定にあった宛先の表示を、まだ決めていないアカウントのアカウント設定に写す分を返す（写すものが無いアカウントは含めない）
export const LEGACY_COMMON_ACCOUNT_KEYS = ["showSentRecipients", "showReceivedRecipients"] as const;
export function legacyAccountSettingsToCopy(common: SyncedSettings | null, accounts: Record<string, AccountSettings>): Record<string, AccountSettings> {
  const out: Record<string, AccountSettings> = {};
  if (!common) return out;
  for (const [account, current] of Object.entries(accounts)) {
    const add: AccountSettings = {};
    for (const k of LEGACY_COMMON_ACCOUNT_KEYS) {
      if (common[k] !== undefined && current[k] === undefined) add[k] = common[k];
    }
    if (Object.keys(add).length > 0) out[account] = add;
  }
  return out;
}
