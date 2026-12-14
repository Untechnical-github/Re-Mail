// Gmail API の読み取り・ラベル操作の取得（送信には使わない。docs/claude/code.md）。/api/emails と /api/notify で共通に使う
import { gmailErrorReason, isRateLimitReason } from "./sendVerify";

// Gmail APIが429（レート制限）や一時的な5xxを返した場合に、指数バックオフ＋ジッターで
// 数回だけ再試行する。特に多アカウント連携時・大きなメールボックスでの一括取得（メッセージ
// 一覧・メッセージ詳細の並列取得）でクォータに触れやすいため、ここで吸収して黙って失敗しないようにする
// fast を付けたときは、待つのは短く1回だけにする（画面の一覧の取得。長く待つより取れた分を先に返し、残りは画面が裏で取り直す）
export async function fetchWithRetry(url: string, init: RequestInit, maxRetries = 3, fast = false): Promise<Response> {
  let lastRes: Response | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, init);
    // Gmail はレート制限を 403（rateLimitExceeded など）でも返すので、それも待ってから取り直す
    const rateLimited403 = res.status === 403 && await isRateLimited403(res);
    if (res.status !== 429 && res.status < 500 && !rateLimited403) return res;
    lastRes = res;
    if (attempt === maxRetries) return res;
    // 実機テストでは、画面を開いたときの一括取得（詳細 約100件）で利用上限に触れ、15秒ほどで戻った。
    // レート制限のときはそれをまたげるよう 2秒 → 4秒 → 8秒 と待つ（Retry-After があればそれに従う、最大10秒）。
    // Workers は待っている間 CPU 時間を使わないので、費用はほぼ増えない
    const retryAfterSec = Number(res.headers.get("Retry-After"));
    const backoffMs = fast
      ? 600 + Math.random() * 400
      : res.status >= 500
      ? 300 * Math.pow(2, attempt) + Math.random() * 200
      : Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 10_000) : 2000 * Math.pow(2, attempt) + Math.random() * 500;
    await new Promise(r => setTimeout(r, backoffMs));
  }
  return lastRes!;
}

// 403 がレート制限によるものか。本文は呼び出し側でも読むので、複製を読む
async function isRateLimited403(res: Response): Promise<boolean> {
  try {
    return isRateLimitReason(gmailErrorReason(await res.clone().json()));
  } catch {
    return false;
  }
}

