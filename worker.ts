// Cloudflare Worker の入り口。OpenNext が作る Worker（.open-next/worker.js）をそのまま使い、
// ページのスクリプトに付ける nonce の処理だけを足す（OpenNext の「カスタム Worker」の書き方）。
// .open-next/worker.js はビルドしたときにできるので、このファイルは型チェック（tsc）の対象から外してある。
// 処理の中身は型チェックされる app/lib/securityHeaders.ts に置き、ここは呼ぶだけにする
// @ts-expect-error -- ビルドしたときにできるファイル
import { default as handler } from "./.open-next/worker.js";
import { generateNonce, withNonceRequest, withNonceResponse } from "./app/lib/securityHeaders";
import { renewWatches } from "./app/lib/gmailWatch";

type Ctx = { waitUntil: (p: Promise<unknown>) => void };

const worker = {
  // ページのスクリプトに付ける nonce を毎回作り、Next.js に渡して、同じ nonce の CSP を HTML の応答に付ける
  // （CSP の script-src から 'unsafe-inline' を外すため。中身は app/lib/securityHeaders.ts）
  async fetch(request: Request, env: CloudflareEnv, ctx: Ctx) {
    const nonce = generateNonce();
    const res = await handler.fetch(withNonceRequest(request, nonce), env, ctx);
    return withNonceResponse(res, nonce);
  },
  // 定期の処理（wrangler.json の triggers.crons）：新着通知の Gmail watch を期限の前に更新し、通知する端末が無いものを止める（README §13.16）。
  // 通知の設定が無ければ、止めるだけ（付ける先の topic が無い）。失敗しても次の回にもう一度試す
  async scheduled(_event: unknown, env: CloudflareEnv, ctx: Ctx) {
    ctx.waitUntil(renewWatches(env.DB, env.GMAIL_PUBSUB_TOPIC, Date.now()).catch(() => {}));
  },
};

export default worker;

// OpenNext が使う Durable Object のクラスも、そのまま出しておく（出さないとデプロイが失敗する）
// @ts-expect-error -- ビルドしたときにできるファイル
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
