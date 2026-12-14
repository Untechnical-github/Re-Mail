// 新着通知の決まり（README §13.16）。純粋な処理だけ（テストする）。
// - Pub/Sub から届いた知らせを読む（Gmail のアドレスと historyId だけ。中身は無い）
// - watch の期限の更新・プッシュの間引き
// - 端末が取ってきた新着から、通知の文を作る（本文は入れない）
import { parseAddress } from "./mime";

// Gmail の watch は7日で切れる。2日を切ったら（定期の処理か、端末が開いたとき）更新する
export const WATCH_RENEW_BEFORE_MS = 2 * 24 * 3600 * 1000;
export function watchNeedsRenewal(expiration: number | null | undefined, now: number): boolean {
  return typeof expiration !== "number" || !Number.isFinite(expiration) || expiration - now < WATCH_RENEW_BEFORE_MS;
}

// 同じアカウントへのプッシュは、この間隔より詰めない（既読・ラベルの付け外しでも Gmail は知らせてくるため。新着は端末が次に起きたときに拾う）
export const PUSH_MIN_INTERVAL_MS = 20_000;
export function shouldPushNow(lastPush: number | null | undefined, now: number): boolean {
  return !lastPush || now - lastPush >= PUSH_MIN_INTERVAL_MS || now < lastPush;
}

// Pub/Sub の push の本文：{ message: { data: base64(JSON { emailAddress, historyId }) } }。形が違えば null
export function parsePubSubPush(body: unknown): { emailAddress: string } | null {
  try {
    const data = (body as { message?: { data?: unknown } } | null)?.message?.data;
    if (typeof data !== "string" || data.length > 4096) return null;
    const json = JSON.parse(atob(data.replace(/-/g, "+").replace(/_/g, "/"))) as { emailAddress?: unknown };
    const email = typeof json.emailAddress === "string" ? json.emailAddress.trim().toLowerCase() : "";
    return /^[^\s@]{1,320}@[^\s@]{1,255}$/.test(email) ? { emailAddress: email } : null;
  } catch {
    return null;
  }
}

// 受け口の確かめ（Pub/Sub の push の URL に付ける合言葉）。長さに関係なく同じ時間で比べる
export function sameSecret(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// 通知を使えるか（サーバーの設定。どれかが無ければ通知だけ使えない。ほかの機能は変わらない）
export type NotifyEnv = { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_SUBJECT?: string; GMAIL_PUBSUB_TOPIC?: string; PUBSUB_VERIFICATION_TOKEN?: string };
export function notifyConfigured(env: NotifyEnv): boolean {
  return !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT && /^projects\/[^/]+\/topics\/[^/]+$/.test(env.GMAIL_PUBSUB_TOPIC || "") && (env.PUBSUB_VERIFICATION_TOKEN || "").length >= 16);
}

// 端末が取ってきた新着（差出人・件名だけ）から通知の文を作る。本文は入れない。
// 1通なら「差出人の名前」と件名、2通以上なら「n件の新着メール」と差出人の名前を並べる
export type PeekMail = { account: string; from: string; subject: string };
export type NotificationText = { title: string; body: string; tag: string };
export const NOTIFY_SUBJECT_MAX = 80;
const nameOf = (from: string) => {
  const p = parseAddress(from || "");
  return (p.name || p.address || "（差出人不明）").slice(0, 40);
};
export function buildNotification(mails: readonly PeekMail[]): NotificationText | null {
  if (mails.length === 0) return null;
  if (mails.length === 1) {
    const m = mails[0];
    const subject = (m.subject || "（件名なし）").replace(/\s+/g, " ").trim().slice(0, NOTIFY_SUBJECT_MAX);
    return { title: nameOf(m.from), body: subject, tag: "remail-new" };
  }
  const names = [...new Set(mails.map(m => nameOf(m.from)))];
  return { title: `${mails.length}件の新着メール`, body: names.slice(0, 3).join("、") + (names.length > 3 ? " ほか" : ""), tag: "remail-new" };
}

// 端末ごと・アカウントごとの「ここまで通知した」時刻。無ければ10分前から。未来の値・壊れた値も同じ
export const PEEK_DEFAULT_LOOKBACK_MS = 10 * 60 * 1000;
export function peekSince(raw: unknown, now: number): number {
  const v = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
  if (v <= 0 || v > now) return now - PEEK_DEFAULT_LOOKBACK_MS;
  // 長く起きていなかった端末に、古い新着をまとめて出さない（1日まで）
  return Math.max(v, now - 24 * 3600 * 1000);
}
