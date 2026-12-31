// 端末（ブラウザ）に置いた Re:Mail のデータを、ログアウト・連携解除のときに消す（絶対ルール1）。
// 共有の PC で別の人がログインしても、前の人のメールの中身・宛先・下書きが残らないようにする
import localforage from "localforage";
import { clearAttachmentCaches, removeAccountAttachmentCaches } from "./attachmentCache";
import { clearDrafts, removeAccountDrafts } from "./drafts";
import { decodeRoomKey } from "./roomKey";
import { ACCOUNT_TAB_STORAGE_KEY, isAccountTabOf } from "./accountTabs";
import { clearMailListCaches, removeAccountMailListCache } from "./mailListCache";
import { PANE_WIDTH_KEYS } from "./paneWidth";
import { SCROLL_HIDE_STORAGE_KEYS } from "./scrollHide";
import { clearBodyCaches, removeAccountBodyCache } from "./mailBodyCache";
import { clearSendAsCaches, removeAccountSendAsCache } from "./sendAsCache";

// 以前のピン留めの端末キャッシュ（メールの中身入り。永続読み込みは 2026-12-11 に廃止）。
// もう書かないが、残っていると中身が端末に残り続けるので、起動時とログアウト・連携解除のときに丸ごと消す
export async function clearLegacyPinnedCache(): Promise<void> {
  try { await localforage.createInstance({ name: "remail", storeName: "pinned" }).clear(); } catch { /* 使えない環境では何も残っていない */ }
}

// 個人の情報を含まない見た目の設定だけは、ログアウトしても残す
const KEEP_ON_LOGOUT = new Set(["remail_chat_cache_limit", "remail_ui_variant", ...Object.values(SCROLL_HIDE_STORAGE_KEYS), ...Object.values(PANE_WIDTH_KEYS)]);

// この端末で最後に使った人。別の人がログインしたら、前の人のデータを消す
export const DEVICE_OWNER_KEY = "remail_device_owner";

function removeKeys(storage: Storage, keep: Set<string>) {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith("remail_") && !keep.has(k)) keys.push(k);
  }
  keys.forEach(k => storage.removeItem(k));
}

// ログアウトしたとき（自分で押した・認証切れ）に、すべてを消す
export async function clearDeviceData(): Promise<void> {
  try { removeKeys(localStorage, KEEP_ON_LOGOUT); } catch { /* 使えない環境では何も残っていない */ }
  try { removeKeys(sessionStorage, new Set()); } catch { /* 同上 */ }
  await Promise.all([
    clearAttachmentCaches(),
    clearLegacyPinnedCache(),
    clearDrafts(),
    // 一覧の端末キャッシュ（本文を除いたメタデータ。mailListCache.ts）
    clearMailListCaches(),
    // 本文の端末キャッシュ（mailBodyCache.ts）
    clearBodyCaches(),
    // sendAs（自分のアドレスの一覧）の端末キャッシュ（sendAsCache.ts）
    clearSendAsCaches(),
    localforage.clear().catch(() => {}),
    // 新着通知の「ここまで通知した」時刻（Service Worker の Cache Storage。/sw.js）
    typeof caches !== "undefined" ? caches.delete("remail-notify-v1").catch(() => false) : Promise.resolve(false),
  ]);
}

// 連携を解除したアカウントの分だけを消す
export async function clearAccountDeviceData(account: string): Promise<void> {
  const target = account.trim().toLowerCase();
  const isTargetRoom = (key: unknown) => {
    try { return typeof key === "string" && decodeRoomKey(key).accountEmail.toLowerCase() === target; } catch { return false; }
  };
  try {
    const drafts = JSON.parse(localStorage.getItem("remail_draft_chats") || "null") as unknown[] | null;
    if (Array.isArray(drafts)) localStorage.setItem("remail_draft_chats", JSON.stringify(drafts.filter(k => !isTargetRoom(k))));
    const pending = JSON.parse(localStorage.getItem("remail_draft_pending_creates") || "null") as unknown[] | null;
    if (Array.isArray(pending)) localStorage.setItem("remail_draft_pending_creates", JSON.stringify(pending.filter(k => !isTargetRoom(k))));
    if (isTargetRoom(localStorage.getItem("remail_selected_sender"))) {
      localStorage.removeItem("remail_selected_sender");
      localStorage.removeItem("remail_scroll_main");
    }
    // チャット一覧のタブ（そのアカウントのタブを選んでいたら消し、残った先頭のタブに戻す）
    if (isAccountTabOf(localStorage.getItem(ACCOUNT_TAB_STORAGE_KEY), target)) localStorage.removeItem(ACCOUNT_TAB_STORAGE_KEY);
    // 開いていた画面の状態（開いていたメール・選択など）は、そのアカウントのものかを見分けにくいので丸ごと消す
    localStorage.removeItem("remail_ui_state");
  } catch { /* 読めない・壊れた値は無視する */ }
  await Promise.all([removeAccountAttachmentCaches(account), clearLegacyPinnedCache(), removeAccountDrafts(account), removeAccountMailListCache(account), removeAccountBodyCache(account), removeAccountSendAsCache(account)]);
}
