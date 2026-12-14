// Gmail の watch（README §13.16）：受信箱の変化を Pub/Sub の topic に知らせてもらう登録。通知を有効にしたアカウントだけに付け、
// 7日の期限が近づいたら更新し、通知する端末が無くなったら止める。サーバーが Gmail に送るのは watch と stop だけで、
// 差出人・件名・本文は取りにいかない（新着の中身は、起こされた端末が自分で取る）
import { getValidAccessToken } from "./googleToken";
import { decryptSecret } from "./tokenCrypto";
import { logWarn } from "./safeLog";
import { deleteWatchByKey, orphanWatches, saveWatch, watchesDue, type WatchRow } from "./notifyStore";
import { WATCH_RENEW_BEFORE_MS } from "./notifyCore";

type Db = CloudflareEnv["DB"];
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

export type WatchResult = { ok: true; expiration: number } | { ok: false; status: number };
export async function startWatch(accessToken: string, topicName: string, doFetch: typeof fetch = fetch): Promise<WatchResult> {
  const res = await doFetch(`${GMAIL}/watch`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    // 受信箱の変化だけ（送信済み・下書きの変化では起こさない）
    body: JSON.stringify({ topicName, labelIds: ["INBOX"], labelFilterBehavior: "include" }),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const data = (await res.json().catch(() => null)) as { expiration?: string | number } | null;
  const expiration = Number(data?.expiration);
  return Number.isFinite(expiration) && expiration > 0 ? { ok: true, expiration } : { ok: false, status: 502 };
}
export async function stopWatch(accessToken: string, doFetch: typeof fetch = fetch): Promise<boolean> {
  const res = await doFetch(`${GMAIL}/stop`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } });
  return res.ok || res.status === 404;
}

// 1つのアカウントの watch を付ける・付け直して保存する（期限が近くなくても付け直す）
export async function ensureWatch(db: Db, account: string, refreshToken: string, topic: string, now: number): Promise<boolean> {
  try {
    const t = await getValidAccessToken(`watch:${account.toLowerCase()}`, null, null, refreshToken);
    const r = await startWatch(t.accessToken, topic);
    if (!r.ok) { logWarn("notify.watch", { status: r.status }); return false; }
    await saveWatch(db, account, t.refreshToken ?? refreshToken, r.expiration, now);
    return true;
  } catch (e) {
    logWarn("notify.watch", {}, e);
    return false;
  }
}

async function stopRow(db: Db, row: WatchRow): Promise<void> {
  try {
    const account = await decryptSecret(row.account_enc);
    const t = await getValidAccessToken(`watch:${account}`, null, null, await decryptSecret(row.refresh_enc));
    await stopWatch(t.accessToken);
  } catch (e) {
    // 止められなくても行は消す（watch は7日で切れ、届いた知らせは送る端末が無いので何もしない）
    logWarn("notify.stop", {}, e);
  }
  await deleteWatchByKey(db, row.account_key);
}
export async function stopWatches(db: Db, rows: WatchRow[]): Promise<void> {
  for (const r of rows) await stopRow(db, r);
}

// 定期の処理（Cron Trigger。worker.ts の scheduled）：期限が近く、通知する端末がある watch を更新し、通知する端末が無い watch を止める
export async function renewWatches(db: Db, topic: string | undefined, now: number): Promise<{ renewed: number; failed: number; stopped: number }> {
  let renewed = 0, failed = 0;
  const orphans = await orphanWatches(db);
  await stopWatches(db, orphans);
  if (!topic) return { renewed, failed, stopped: orphans.length };
  for (const row of await watchesDue(db, now + WATCH_RENEW_BEFORE_MS)) {
    try {
      const ok = await ensureWatch(db, await decryptSecret(row.account_enc), await decryptSecret(row.refresh_enc), topic, now);
      if (ok) renewed++; else failed++;
    } catch (e) {
      failed++;
      logWarn("notify.renew", {}, e);
    }
  }
  return { renewed, failed, stopped: orphans.length };
}
