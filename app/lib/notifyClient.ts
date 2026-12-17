// 新着通知の端末側の決まり（README §13.16）。純粋な処理だけ（テストする）。
// この端末で通知するアカウントは、端末だけに置く（remail_notify_accounts。ログアウトで消える）。どの端末で受けるかは端末ごとに決めるため。
// 全体のオン／オフも端末ごと（remail_notify_enabled。保存が無ければオン＝以前のアカウントごとの設定をそのまま使う）
export const NOTIFY_ACCOUNTS_KEY = "remail_notify_accounts";
export const NOTIFY_ENABLED_KEY = "remail_notify_enabled";

export function readNotifyEnabled(raw: string | null): boolean {
  return raw !== "false";
}
// 全体がオフの間は、どのアカウントも通知しない（アカウントごとの設定は保持する）
export function effectiveNotifyAccounts(enabled: boolean, list: readonly string[]): string[] {
  return enabled ? [...list] : [];
}

export function readNotifyAccounts(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw || "[]") as unknown;
    return Array.isArray(v) ? [...new Set(v.filter((a): a is string => typeof a === "string" && a.includes("@")).map(a => a.trim().toLowerCase()))].slice(0, 20) : [];
  } catch {
    return [];
  }
}
export function toggleNotifyAccount(list: readonly string[], account: string, on: boolean): string[] {
  const a = account.trim().toLowerCase();
  return on ? [...new Set([...list, a])] : list.filter(x => x !== a);
}
// ログインしているアカウントだけに絞る（ログアウトしたアカウントは通知しない）
export function onlyLoggedIn(list: readonly string[], loggedIn: readonly string[]): string[] {
  const set = new Set(loggedIn.map(a => a.trim().toLowerCase()));
  return list.filter(a => set.has(a));
}

// 画面に出す状態
export type NotifyStatus =
  | "unsupported"     // このブラウザは Web Push を使えない
  | "ios-install"     // iPhone・iPad：ホーム画面に追加してから開く必要がある
  | "not-configured"  // サーバーの設定（VAPID・Pub/Sub）がまだ無い
  | "denied"          // 通知を拒否している（ブラウザの設定で許可し直す）
  | "ready";          // 使える（許可がまだなら、オンにしたときに聞く）
export function notifyStatus(env: {
  hasPush: boolean; hasNotification: boolean; isIos: boolean; standalone: boolean; configured: boolean | null; permission: string;
}): NotifyStatus {
  if (env.isIos && !env.standalone) return "ios-install";
  if (!env.hasPush || !env.hasNotification) return "unsupported";
  if (env.configured === false) return "not-configured";
  if (env.permission === "denied") return "denied";
  return "ready";
}
export const NOTIFY_STATUS_TEXT: Record<NotifyStatus, string> = {
  unsupported: "このブラウザでは新着の通知を使えません。",
  "ios-install": "iPhone・iPad では、Safari の共有ボタンから「ホーム画面に追加」して、ホーム画面の Re:Mail から開くと通知を使えます。",
  "not-configured": "新着の通知は、まだこのサーバーで準備ができていません（管理者の設定待ち）。",
  denied: "通知が拒否されています。ブラウザ（スマホは設定アプリ）のサイトの設定で、このサイトの通知を「許可」にしてください。",
  ready: "",
};

// VAPID の公開鍵（base64url）を、PushManager.subscribe の applicationServerKey の形にする
export function applicationServerKey(publicKey: string): Uint8Array<ArrayBuffer> {
  const b64 = publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (publicKey.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
