// Gmail watch の知らせ（Pub/Sub の push）の受け口（README §9.8・§13.16）。届くのはアカウントのアドレスと historyId だけ。
// ここでは Gmail API を呼ばない（差出人・件名・本文を取りにいかない）。そのアカウントを通知する端末を、中身の無い Web Push で起こすだけ。
// 確かめ：Pub/Sub の push の URL に付けた合言葉（PUBSUB_VERIFICATION_TOKEN）。合わなければ 403。
// それ以外は 204 を返す（Pub/Sub に送り直させない。届かなかった新着は、端末が次に起きたときに拾う）
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { notifyConfigured, parsePubSubPush, sameSecret, shouldPushNow } from "../../../lib/notifyCore";
import { endpointsForAccount, forgetSubscriptionByKey, getWatch, markPushed } from "../../../lib/notifyStore";
import { sendEmptyPush } from "../../../lib/webPush";
import { logError, logInfo } from "../../../lib/safeLog";

const done = () => new Response(null, { status: 204 });

export async function POST(request: Request) {
  const { env } = getCloudflareContext();
  const token = new URL(request.url).searchParams.get("token");
  if (!sameSecret(token, env.PUBSUB_VERIFICATION_TOKEN)) return new Response(null, { status: 403 });
  if (!notifyConfigured(env)) return done();
  try {
    const raw = await request.text();
    if (raw.length > 16_384) return done();
    const msg = parsePubSubPush(JSON.parse(raw));
    if (!msg) return done();
    const db = env.DB;
    const now = Date.now();
    const watch = await getWatch(db, msg.emailAddress);
    // watch を付けていない（止めた）アカウント・続けて届いた知らせは起こさない
    if (!watch || !shouldPushNow(watch.last_push, now)) return done();
    await markPushed(db, msg.emailAddress, now);
    const keys = { publicKey: env.VAPID_PUBLIC_KEY as string, privateKey: env.VAPID_PRIVATE_KEY as string, subject: env.VAPID_SUBJECT as string };
    const targets = await endpointsForAccount(db, msg.emailAddress);
    let sent = 0, gone = 0;
    await Promise.all(targets.map(async t => {
      const r = await sendEmptyPush(t.endpoint, keys, now);
      if (r === "sent") sent++;
      if (r === "gone") { gone++; await forgetSubscriptionByKey(db, t.subKey); }
    }));
    // ログには数だけを出す（送れた数と、受け口が無くなって消した数）
    logInfo("notify.push", { count: sent });
    if (gone > 0) logInfo("notify.push.gone", { count: gone });
  } catch (e) {
    logError("notify.pubsub", {}, e);
  }
  return done();
}
