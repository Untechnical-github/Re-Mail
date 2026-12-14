// 新着通知の D1 の読み書き（README §8・§13.16）。キーは HMAC、アドレス・受け口・トークンは暗号化（tokenCrypto.ts）。
// メールの中身は置かない。鍵が無ければ例外（平文で書く道は無い）
import { decryptSecret, encryptSecret, hmacId } from "./tokenCrypto";

type Db = CloudflareEnv["DB"];

const norm = (a: string) => a.trim().toLowerCase();
export const subKeyOf = (endpoint: string) => hmacId(`push-sub:${endpoint}`);
export const ownerKeyOf = (email: string) => hmacId(`push-owner:${norm(email)}`);
export const accountKeyOf = (email: string) => hmacId(`push-account:${norm(email)}`);
// 1つの端末で通知できるアカウントの数の上限
export const MAX_TARGETS_PER_SUB = 20;

// 端末の登録と、その端末で通知するアカウントを置き換える（無くなったアカウントの分は消す）。受け口を持っているのはその端末だけなので、
// 持ち主（ログインのアカウント）が変わっていても置き換える。外したアカウントのうち、通知する端末が1つも無くなったもののキーを返す（watch を止めるため）
export async function saveSubscription(db: Db, owner: string, endpoint: string, accounts: string[], now: number): Promise<string[]> {
  const subKey = await subKeyOf(endpoint);
  const list = [...new Set(accounts.map(norm))].slice(0, MAX_TARGETS_PER_SUB);
  const prev = ((await db.prepare("SELECT account_key FROM push_targets WHERE sub_key = ?").bind(subKey).all()).results as { account_key: string }[]).map(r => r.account_key);
  const nextKeys = await Promise.all(list.map(accountKeyOf));
  const stmts = [
    db.prepare("INSERT INTO push_subscriptions (sub_key, owner_key, endpoint_enc, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(sub_key) DO UPDATE SET owner_key = excluded.owner_key, endpoint_enc = excluded.endpoint_enc, updated_at = excluded.updated_at")
      .bind(subKey, await ownerKeyOf(owner), await encryptSecret(endpoint), now),
    db.prepare("DELETE FROM push_targets WHERE sub_key = ?").bind(subKey),
  ];
  for (const a of list) {
    stmts.push(db.prepare("INSERT INTO push_targets (sub_key, account_key, account_enc) VALUES (?, ?, ?)").bind(subKey, await accountKeyOf(a), await encryptSecret(a)));
  }
  await db.batch(stmts);
  return orphanedAccountKeys(db, prev.filter(k => !nextKeys.includes(k)));
}

// 端末の登録を消す（その端末だけ）。消したあと、通知する端末が1つも無くなったアカウントを返す（watch を止めるため）
export async function deleteSubscription(db: Db, owner: string, endpoint: string): Promise<string[]> {
  const subKey = await subKeyOf(endpoint);
  const ownerKey = await ownerKeyOf(owner);
  const own = await db.prepare("SELECT sub_key FROM push_subscriptions WHERE sub_key = ? AND owner_key = ?").bind(subKey, ownerKey).all<{ sub_key: string }>();
  if (own.results.length === 0) return [];
  const targets = await db.prepare("SELECT account_key FROM push_targets WHERE sub_key = ?").bind(subKey).all<{ account_key: string }>();
  await db.batch([
    db.prepare("DELETE FROM push_targets WHERE sub_key = ?").bind(subKey),
    db.prepare("DELETE FROM push_subscriptions WHERE sub_key = ?").bind(subKey),
  ]);
  return orphanedAccountKeys(db, (targets.results as { account_key: string }[]).map(t => t.account_key));
}

// 本人のすべての端末から、そのアカウントの通知を外す（そのアカウントからログアウトしたとき）。外したあと誰も通知しなければ、そのアカウントのキーを返す
export async function removeAccountForOwner(db: Db, owner: string, account: string): Promise<string[]> {
  const ownerKey = await ownerKeyOf(owner);
  const accountKey = await accountKeyOf(account);
  await db.prepare("DELETE FROM push_targets WHERE account_key = ? AND sub_key IN (SELECT sub_key FROM push_subscriptions WHERE owner_key = ?)").bind(accountKey, ownerKey).run();
  return orphanedAccountKeys(db, [accountKey]);
}

// 通知する端末が1つも無いアカウントのキー
export async function orphanedAccountKeys(db: Db, keys: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const k of [...new Set(keys)]) {
    const r = await db.prepare("SELECT 1 AS x FROM push_targets WHERE account_key = ? LIMIT 1").bind(k).all();
    if (r.results.length === 0) out.push(k);
  }
  return out;
}

// その端末で通知するアカウント（本人の登録のときだけ。ほかの人の受け口を指定しても何も返さない）
export async function targetsOf(db: Db, owner: string, endpoint: string): Promise<string[]> {
  const subKey = await subKeyOf(endpoint);
  const r = await db.prepare("SELECT t.account_enc FROM push_targets t JOIN push_subscriptions s ON s.sub_key = t.sub_key WHERE t.sub_key = ? AND s.owner_key = ?")
    .bind(subKey, await ownerKeyOf(owner)).all<{ account_enc: string }>();
  const out: string[] = [];
  for (const row of r.results) out.push(await decryptSecret(row.account_enc));
  return out;
}

// Pub/Sub の知らせ：そのアカウントを通知する端末の受け口（復号したもの）と、そのキー
export async function endpointsForAccount(db: Db, account: string): Promise<{ subKey: string; endpoint: string }[]> {
  const r = await db.prepare("SELECT s.sub_key, s.endpoint_enc FROM push_targets t JOIN push_subscriptions s ON s.sub_key = t.sub_key WHERE t.account_key = ? LIMIT 50")
    .bind(await accountKeyOf(account)).all<{ sub_key: string; endpoint_enc: string }>();
  const out: { subKey: string; endpoint: string }[] = [];
  for (const row of r.results) out.push({ subKey: row.sub_key, endpoint: await decryptSecret(row.endpoint_enc) });
  return out;
}

// 受け口が無くなった（ブラウザが登録を消した）端末を消す
export async function forgetSubscriptionByKey(db: Db, subKey: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM push_targets WHERE sub_key = ?").bind(subKey),
    db.prepare("DELETE FROM push_subscriptions WHERE sub_key = ?").bind(subKey),
  ]);
}

// ---- watch ----
export type WatchRow = { account_key: string; account_enc: string; refresh_enc: string; expiration: number; last_push: number };
export async function getWatch(db: Db, account: string): Promise<WatchRow | null> {
  const r = await db.prepare("SELECT account_key, account_enc, refresh_enc, expiration, last_push FROM gmail_watches WHERE account_key = ?").bind(await accountKeyOf(account)).all<WatchRow>();
  return r.results[0] || null;
}
export async function saveWatch(db: Db, account: string, refreshToken: string, expiration: number, now: number): Promise<void> {
  await db.prepare("INSERT INTO gmail_watches (account_key, account_enc, refresh_enc, expiration, last_push, updated_at) VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT(account_key) DO UPDATE SET account_enc = excluded.account_enc, refresh_enc = excluded.refresh_enc, expiration = excluded.expiration, updated_at = excluded.updated_at")
    .bind(await accountKeyOf(account), await encryptSecret(norm(account)), await encryptSecret(refreshToken), expiration, now).run();
}
export async function markPushed(db: Db, account: string, now: number): Promise<void> {
  await db.prepare("UPDATE gmail_watches SET last_push = ? WHERE account_key = ?").bind(now, await accountKeyOf(account)).run();
}
// 期限が近い watch（定期の更新。通知する端末があるものだけ）
export async function watchesDue(db: Db, before: number, limit = 200): Promise<WatchRow[]> {
  const r = await db.prepare("SELECT w.account_key, w.account_enc, w.refresh_enc, w.expiration, w.last_push FROM gmail_watches w WHERE w.expiration < ? AND EXISTS (SELECT 1 FROM push_targets t WHERE t.account_key = w.account_key) LIMIT ?")
    .bind(before, limit).all<WatchRow>();
  return r.results;
}
// 通知する端末が無い watch（止めて消す）
export async function orphanWatches(db: Db, limit = 200): Promise<WatchRow[]> {
  const r = await db.prepare("SELECT w.account_key, w.account_enc, w.refresh_enc, w.expiration, w.last_push FROM gmail_watches w WHERE NOT EXISTS (SELECT 1 FROM push_targets t WHERE t.account_key = w.account_key) LIMIT ?")
    .bind(limit).all<WatchRow>();
  return r.results;
}
export async function watchesByKeys(db: Db, keys: string[]): Promise<WatchRow[]> {
  const out: WatchRow[] = [];
  for (const k of keys) {
    const r = await db.prepare("SELECT account_key, account_enc, refresh_enc, expiration, last_push FROM gmail_watches WHERE account_key = ?").bind(k).all<WatchRow>();
    if (r.results[0]) out.push(r.results[0]);
  }
  return out;
}
export async function deleteWatchByKey(db: Db, accountKey: string): Promise<void> {
  await db.prepare("DELETE FROM gmail_watches WHERE account_key = ?").bind(accountKey).run();
}
