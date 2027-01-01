// チャット一覧の上のタブ（README §14.3）。いちばん左に「すべて」、その右にアカウントと自分のアドレスを1列に並べる（チェックボックスは無い）。
// アドレスのタブは「アカウント＋自分のアドレス」の組で、個人・グループのチャットはその組のものだけを出す。「すべて」は全アカウント・全アドレスのチャット。
// 選んでいるタブは端末に保存する（remail_ で始まるのでログアウトで消える。deviceData.ts）
import { normalizeAddress } from "./ownAddresses";

export const ACCOUNT_TAB_STORAGE_KEY = "remail_active_account_tab";
// チャット一覧のスクロールする要素（スクロール位置の保存・復元で探す）
export const CHAT_LIST_SCROLL_SELECTOR = "[data-chat-list-scroll]";

// アカウントのアドレスを比べる（大文字小文字と前後の空白は区別しない）
export function sameAccount(a: string, b: string): boolean {
  return normalizeAddress(a) === normalizeAddress(b);
}

// 「すべて」タブの名前（アドレスのタブの名前は「アカウント␣アドレス」なので重ならない）
export const ALL_ACCOUNT_TAB = "all";

export type AccountTab = {
  // 保存・比較に使う名前（「アカウント␣自分のアドレス」。どちらも小文字）
  key: string;
  // アカウントのアドレス（ログインしたときの書き方のまま）
  account: string;
  // 自分のアドレス（小文字）
  address: string;
  // アカウントの主アドレスのタブか
  primary: boolean;
};

// タブの名前。アカウントと自分のアドレスを空白でつなぐ（同じアドレスがほかのアカウントの sendAs にもあることがあるので、アカウントも含める）
export function accountTabKey(account: string, address: string): string {
  return `${normalizeAddress(account)} ${normalizeAddress(address)}`;
}

// 保存してあったタブの名前を、アカウントと自分のアドレスに分ける。空白が無い値は以前のアカウントだけの形（address は ""）
export function parseAccountTabKey(saved: string | null | undefined): { account: string; address: string } {
  const v = (saved || "").slice(0, 1000).trim();
  const i = v.indexOf(" ");
  if (i < 0) return { account: normalizeAddress(v), address: "" };
  return { account: normalizeAddress(v.slice(0, i)), address: normalizeAddress(v.slice(i + 1)) };
}

// 保存してあったタブの値がそのアカウントのものか（アカウントをログアウトしたときに消すかどうか。新しい形・以前のアカウントだけの形の両方。
// 「すべて」はどのアカウントのものでもないので残す）
export function isAccountTabOf(saved: string | null | undefined, account: string): boolean {
  const target = normalizeAddress(account);
  if (!target || (saved || "").trim() === ALL_ACCOUNT_TAB) return false;
  return parseAccountTabKey(saved).account === target;
}

// タブの並び：アカウント（ログインした順。先頭がメインアカウント）ごとに、主アドレス → そのアカウントのほかの自分のアドレス
// （sendAs の別名・受信専用アドレス。addresses は ownAddressList の順）。同じアカウントの中で重なるアドレスは1つにする
export function accountTabList(accounts: { account: string; addresses: string[] }[]): AccountTab[] {
  const out: AccountTab[] = [];
  const seen = new Set<string>();
  for (const { account, addresses } of accounts) {
    const primary = normalizeAddress(account);
    if (!primary) continue;
    for (const address of [primary, ...addresses.map(normalizeAddress)]) {
      const key = accountTabKey(account, address);
      if (!address || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, account, address, primary: address === primary });
    }
  }
  return out;
}

// タブバーに並べるタブの名前。アドレスのタブが2つ以上のときだけ、いちばん左に「すべて」を置く
// （アドレスのタブが1つだけなら「すべて」と同じ内容なので出さない。タブバー自体もこの長さが2以上のときだけ出す）
export function tabBarKeys(tabs: AccountTab[]): string[] {
  const keys = tabs.map(t => t.key);
  return keys.length > 1 ? [ALL_ACCOUNT_TAB, ...keys] : keys;
}

// 保存してあったタブを、今のタブの並びに合わせる。
// - 「すべて」（"all"）は、アドレスのタブが2つ以上あれば「すべて」（1つだけならそのタブ）
// - 「アカウント␣自分のアドレス」でそのタブがあればそのタブ
// - アカウントだけの以前の形・そのアカウントの自分のアドレスが無くなった（まだ読めていない）ときは、そのアカウントの主アドレスのタブ
// - 空・壊れた値・ログアウトしたアカウントは、いちばん左のタブ（「すべて」。出さないときはメインアカウントの主アドレス）
// タブがまだ無ければ ""。保存してある値は変えない（アカウント・自分のアドレスの一覧が揃ったら、改めてこれで解決する）
export function resolveAccountTab(saved: string | null | undefined, tabs: AccountTab[]): string {
  if (tabs.length === 0) return "";
  const leftmost = tabBarKeys(tabs)[0];
  if ((saved || "").trim() === ALL_ACCOUNT_TAB) return leftmost;
  const { account, address } = parseAccountTabKey(saved);
  if (account) {
    if (address) {
      const exact = tabs.find(t => t.key === accountTabKey(account, address));
      if (exact) return exact.key;
    }
    const primary = tabs.find(t => t.primary && sameAccount(t.account, account));
    if (primary) return primary.key;
  }
  return leftmost;
}

// ＋ボタン（作成）・フィルターボタンで開く対象のタブ。アドレスのタブならそのタブ、「すべて」なら右隣のタブ（先頭のアドレスのタブ）。無ければ null
export function actionTabOf(tabs: AccountTab[], key: string): AccountTab | null {
  if (key === ALL_ACCOUNT_TAB) return tabs[0] || null;
  return tabs.find(t => t.key === key) || null;
}

// そのタブで作成・フィルターの対象にするアカウント（「すべて」なら先頭のアドレスのタブのアカウント。タブが無ければ ""）
export function accountOfTab(tabs: AccountTab[], key: string): string {
  return actionTabOf(tabs, key)?.account || "";
}

// チャット（アカウント＋自分のアドレス）が入るタブ。そのアカウントにそのアドレスのタブが無い（自分のアドレスがまだ読めていない・
// 無くなった）チャットは、一覧から消えないよう主アドレスのタブに入れる。アカウントのタブが無ければ ""
export function roomTabKey(tabs: AccountTab[], account: string, ownAddress: string): string {
  const exact = tabs.find(t => t.key === accountTabKey(account, ownAddress));
  if (exact) return exact.key;
  return tabs.find(t => t.primary && sameAccount(t.account, account))?.key || "";
}

// そのタブにチャットを出すか。個人・グループとも、そのチャットが入るタブ（アカウント＋自分のアドレス）だけ。
// 「すべて」はログインしているアカウントのチャットすべて
export function isRoomShownInTab(tabs: AccountTab[], tab: string, room: { account: string; ownAddress: string }): boolean {
  if (!tab) return false;
  const key = roomTabKey(tabs, room.account, room.ownAddress);
  if (tab === ALL_ACCOUNT_TAB) return !!key;
  return key === tab;
}

// そのタブでメール・下書きの知らせを出すアカウントか（「すべて」なら全アカウント）
export function isAccountInTab(tabs: AccountTab[], tab: string, account: string): boolean {
  if (tab === ALL_ACCOUNT_TAB) return tabs.some(t => sameAccount(t.account, account));
  const a = tabs.find(t => t.key === tab)?.account;
  return !!a && sameAccount(a, account);
}

// 一覧の行に、受け取ったアドレスとアカウントのアイコンを出すか（「すべて」タブだけ）
export function showsRoomOwnAddress(tab: string): boolean {
  return tab === ALL_ACCOUNT_TAB;
}

// タブを（タップ・横スワイプで）切り替えてよいか。選択モード中（チャット・メールとも）は切り替えない（README §14.3）
export function canSwitchAccountTab(selectionMode: string): boolean {
  return selectionMode === "none";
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

// 指の動きが横（"x"）か縦（"y"）かを決める。動きが小さいうちは決めない（null）。横に決まったら一覧を横に滑らせ、縦なら普通にスクロールさせる。
// 横は、横の動きが縦の SWIPE_AXIS_RATIO（2）倍以上のときだけ（2026-12-31 本人指示。上下スクロールで反応しないよう狭めた）。
// 縦以上に動いたら縦。その間（斜め）は決めず、SWIPE_AXIS_GIVEUP（30px）動いても横に決まらなければ縦。
// ホーム・メッセージ画面・ナビゲーションバー・ホイールが同じこの関数を通る
export const SWIPE_AXIS_RATIO = 2;
export const SWIPE_AXIS_GIVEUP = 30;
export function swipeAxis(dx: number, dy: number, threshold = 10): "x" | "y" | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.max(ax, ay) < threshold) return null;
  if (ax >= ay * SWIPE_AXIS_RATIO) return "x";
  if (ay >= ax) return "y";
  return Math.max(ax, ay) >= SWIPE_AXIS_GIVEUP ? "y" : null;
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

// 横スライドで滑り込む隣のタブの一覧の縦の置き方（文書ごとスクロールする画面。スマホの新しいUI。2026-12-21 Playlist 方式）。
// 切り替えたあとに戻すスクロール位置（saved。切り替え後の文書の長さで切り詰める）で見たときと同じ所に中身を置く
// （スライド中と切り替え後で中身の縦位置がずれると、終わった瞬間に一覧が飛ぶ）。
// 位置はどれも文書の上端からの px。切り替え後の文書の高さは、一覧の中身を隣の一覧に置き換えたもの（一覧の画面の最低の高さは下回らない）。
// 返すのは、一覧の上端から見た枠の位置（top）と高さ（今画面に見えている部分だけ。文書を伸ばさない）と、枠の中で中身をずらす量（shift）
export function documentSlidePreview(m: {
  saved: number; scrollY: number; viewportHeight: number;
  listTop: number; previewHeight: number;
  paneTop: number; paneMinHeight: number; belowPane: number;
}): { top: number; height: number; shift: number } {
  const n = (v: number) => (Number.isFinite(v) ? v : 0);
  const scrollY = Math.max(0, n(m.scrollY));
  const viewportHeight = Math.max(0, n(m.viewportHeight));
  const listTop = n(m.listTop);
  const docAfter = Math.max(n(m.paneTop) + Math.max(0, n(m.paneMinHeight)), listTop + Math.max(0, n(m.previewHeight))) + Math.max(0, n(m.belowPane));
  const target = Math.min(Math.max(0, n(m.saved)), Math.max(0, docAfter - viewportHeight));
  const top = Math.max(0, scrollY - listTop);
  const height = Math.max(0, viewportHeight - Math.max(0, listTop - scrollY));
  return { top, height, shift: scrollY - target - top };
}

// 種類のタブ（個人／グループ。README §14.3）をタップで切り替えたとき、新しい一覧が滑り込んでくる向き。
// 個人は左、グループは右に並ぶので、グループへは右から（1）、個人へは左から（-1）。同じタブ・知らない値なら滑らせない（0）
export function chatTabSlideFrom(from: string, to: string, order: readonly string[] = ["individual", "archive", "spam", "trash", "promotions", "social", "forums", "updates", "otp", "starred", "important", "unread", "unreplied", "draft"]): -1 | 0 | 1 {
  const a = order.indexOf(from), b = order.indexOf(to);
  if (a < 0 || b < 0 || a === b) return 0;
  return b > a ? 1 : -1;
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
