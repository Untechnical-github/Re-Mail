// チャット一覧の上のアカウントタブ（README §14.3）。先頭の「すべて」（全アカウント合算。従来のアカウント／アドレスの
// チェックボックスで絞る）と、アカウントごとのタブ（そのアカウントだけ。自分のアドレスのチェックボックスはそのアカウント分だけ見る）。
// 選んでいるタブは端末に保存する（remail_ で始まるのでログアウトで消える。deviceData.ts）
import { isOwnAddressVisible, ownAddressCheckKey } from "./ownAddresses";

export const ALL_ACCOUNTS_TAB = "all";
export const ACCOUNT_TAB_STORAGE_KEY = "remail_active_account_tab";
// チャット一覧のスクロールする要素（スクロール位置の保存・復元で探す）
export const CHAT_LIST_SCROLL_SELECTOR = "[data-chat-list-scroll]";

const norm = (a: string) => (a || "").trim().toLowerCase();

export function sameAccount(a: string, b: string): boolean {
  return norm(a) === norm(b);
}

// タブの並び：「すべて」→ アカウント（ログインした順）
export function accountTabKeys(accounts: string[]): string[] {
  return [ALL_ACCOUNTS_TAB, ...accounts.filter(Boolean)];
}

// 保存してあったタブを、今ログインしているアカウントに合わせる（ログアウトしたアカウント・壊れた値は「すべて」に戻す）
export function resolveAccountTab(saved: string | null | undefined, accounts: string[]): string {
  if (!saved || saved === ALL_ACCOUNTS_TAB) return ALL_ACCOUNTS_TAB;
  return accounts.find(a => sameAccount(a, saved)) || ALL_ACCOUNTS_TAB;
}

// そのタブでアカウントのメールを出すか。「すべて」ではアカウントのチェックボックス、アカウントのタブではそのアカウントだけ
export function isAccountShownInTab(tab: string, checkAccounts: Record<string, boolean>, account: string): boolean {
  if (tab === ALL_ACCOUNTS_TAB) return checkAccounts[account] !== false;
  return sameAccount(tab, account);
}

// そのタブで自分のアドレスのチャットを出すか。アカウントのタブでは、アカウントのチェック（「すべて」用）は見ずに、アドレスのチェックだけを見る
export function isOwnAddressShownInTab(tab: string, checkAccounts: Record<string, boolean>, checkOwn: Record<string, boolean>, account: string, address: string): boolean {
  if (tab === ALL_ACCOUNTS_TAB) return isOwnAddressVisible(checkAccounts, checkOwn, account, address);
  if (!sameAccount(tab, account)) return false;
  return checkOwn[ownAddressCheckKey(account, address)] !== false;
}

// 隣のタブ（dir: -1 は左、1 は右）。端なら null
export function adjacentTab(tabs: string[], current: string, dir: -1 | 1): string | null {
  const i = tabs.indexOf(current);
  if (i < 0) return null;
  return tabs[i + dir] ?? null;
}

// 横スワイプの指の移動量（dx。左へ動かすと負）を、一覧をずらす量にする。隣のタブが無い側は抵抗をつけて少しだけ動かす
export function swipeOffset(dx: number, width: number, hasPrev: boolean, hasNext: boolean): number {
  if (!Number.isFinite(dx) || width <= 0) return 0;
  const clamped = Math.max(-width, Math.min(width, dx));
  if ((clamped > 0 && !hasPrev) || (clamped < 0 && !hasNext)) return clamped * 0.25;
  return clamped;
}

// 指の動きが横（"x"）か縦（"y"）かを決める。動きが小さいうちは決めない（null）。横に決まったら一覧を横に滑らせ、縦なら普通にスクロールさせる
export function swipeAxis(dx: number, dy: number, threshold = 10): "x" | "y" | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.max(ax, ay) < threshold) return null;
  return ax > ay ? "x" : "y";
}

// 選択中のタブの下線の位置。スワイプの途中（progress 0〜1）は、今のタブから隣のタブへ位置と幅をなめらかに移す
export function underlineAt(from: { left: number; width: number }, to: { left: number; width: number }, progress: number): { left: number; width: number } {
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  return { left: from.left + (to.left - from.left) * p, width: from.width + (to.width - from.width) * p };
}

// 指を離したとき：幅の3割を超えたか、速く払ったら隣へ（左へ払う＝右のタブへ 1、右へ払う＝左のタブへ -1）。それ以外は元に戻す（0）
export function swipeResult(dx: number, width: number, velocity: number, hasPrev: boolean, hasNext: boolean): -1 | 0 | 1 {
  if (!Number.isFinite(dx) || width <= 0) return 0;
  const fast = Math.abs(velocity) > 0.5 && Math.abs(dx) > 20;
  const far = Math.abs(dx) > width * 0.3;
  if (!fast && !far) return 0;
  if (dx < 0) return hasNext ? 1 : 0;
  return hasPrev ? -1 : 0;
}

// 右下の＋ボタン（作成）を出すか（README §14.3）。チャット一覧を見ているときだけ：選択モード中・モーダルや確認画面を出している間・
// モバイルでチャットを開いているときは出さない
export function shouldShowComposeFab(s: { isMobile: boolean; selectedSender: string | null; selectionMode: string; overlayOpen: boolean }): boolean {
  if (s.overlayOpen) return false;
  if (s.selectionMode !== "none") return false;
  if (s.isMobile && s.selectedSender) return false;
  return true;
}

// アクションバーを出すか：チャット（isChat）かメールを選んでいる間だけ
export function shouldShowActionBar(selectionMode: string, isChat: boolean): boolean {
  return selectionMode.startsWith(isChat ? "chat_" : "msg_");
}
