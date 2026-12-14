// 新着通知（README §9.8・§13.16）：端末の登録（開くたびにも送り、watch の期限が近ければ付け直す）・解除、起こされた端末が新着の差出人・件名を取る（peek）。
// どれもログインしている本人のアカウントだけ。設定（VAPID・Pub/Sub）が無ければ通知だけが使えない（503 NOT_CONFIGURED）
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { auth } from "../../../auth";
import { resolveAccessToken } from "../../lib/serverAccessToken";
import { findLinkedAccount, listLinkedAccountEmails } from "../../lib/linkedAccountsStore";
import { decryptSecret } from "../../lib/tokenCrypto";
import { isAllowedPushEndpoint } from "../../lib/webPush";
import { buildNotification, notifyConfigured, peekSince, watchNeedsRenewal, type PeekMail } from "../../lib/notifyCore";
import { deleteSubscription, getWatch, removeAccountForOwner, saveSubscription, targetsOf, watchesByKeys, MAX_TARGETS_PER_SUB } from "../../lib/notifyStore";
import { ensureWatch, stopWatches } from "../../lib/gmailWatch";
import { liteMessageQuery, parseMessageLite, type GmailMessage } from "../../lib/messageParse";
import { fetchWithRetry } from "../../lib/gmailFetch";
import { logError, logWarn } from "../../lib/safeLog";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
// 1回の peek で1アカウントから取る新着の数
const PEEK_MAX = 5;

export async function GET() {
  const { env } = getCloudflareContext();
  return NextResponse.json({ configured: notifyConfigured(env), vapidPublicKey: notifyConfigured(env) ? env.VAPID_PUBLIC_KEY : null });
}

// そのアカウントのリフレッシュトークン（watch の付け直しに使う）。ログインのアカウントはセッション、ほかは linked_accounts
async function refreshTokenFor(session: { user?: { email?: string | null } | null; refreshToken?: string }, account: string): Promise<string | null> {
  const me = session.user?.email || "";
  if (same(account, me)) return session.refreshToken || null;
  const row = await findLinkedAccount(getCloudflareContext().env.DB, me, account);
  return row?.refresh_token ? decryptSecret(row.refresh_token) : null;
}

export async function POST(request: Request) {
  const session = await auth();
  const me = session?.user?.email;
  if (!session || !me || session.error === "RefreshAccessTokenError") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { env } = getCloudflareContext();
  const db = env.DB;
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  const action = body.action;
  const endpoint = body.endpoint;
  const now = Date.now();
  try {
    // 端末の登録を消す・ログアウトしたアカウントを外すのは、設定が無くてもできる（あとから設定を消したときも止められるように）
    if (action === "unsubscribe") {
      if (!isAllowedPushEndpoint(endpoint)) return NextResponse.json({ ok: true });
      await stopWatches(db, await watchesByKeys(db, await deleteSubscription(db, me, endpoint)));
      return NextResponse.json({ ok: true });
    }
    if (action === "removeAccount") {
      const account = typeof body.account === "string" ? body.account : "";
      if (!account) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      await stopWatches(db, await watchesByKeys(db, await removeAccountForOwner(db, me, account)));
      return NextResponse.json({ ok: true });
    }
    if (!notifyConfigured(env)) return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 503 });
    if (!isAllowedPushEndpoint(endpoint)) return NextResponse.json({ error: "INVALID_ENDPOINT" }, { status: 400 });
    const mine = [me, ...(await listLinkedAccountEmails(db, me))];

    if (action === "subscribe") {
      const wanted = Array.isArray(body.accounts) ? body.accounts.filter((a): a is string => typeof a === "string") : [];
      const accounts = wanted.filter(a => mine.some(m => same(m, a))).slice(0, MAX_TARGETS_PER_SUB);
      const orphaned = await saveSubscription(db, me, endpoint, accounts, now);
      // 通知するアカウントに watch を付ける（無い・期限が近いものだけ）
      let failed = 0;
      for (const a of accounts) {
        const w = await getWatch(db, a);
        if (w && !watchNeedsRenewal(w.expiration, now)) continue;
        const rt = await refreshTokenFor(session, a);
        if (!rt || !(await ensureWatch(db, a, rt, env.GMAIL_PUBSUB_TOPIC as string, now))) failed++;
      }
      // この端末から外したアカウント（ログアウトしたアカウントも）で、ほかに通知する端末が無いものの watch を止める
      await stopWatches(db, await watchesByKeys(db, orphaned));
      return NextResponse.json({ ok: true, accounts, failed });
    }

    if (action === "peek") {
      // 起こされた端末（Service Worker）が、その端末で通知するアカウントの新着の差出人・件名を取る（本文は取らない）。
      // since はアカウントごとの「ここまで通知した」時刻。返す cursor を次の since にする
      const since = (body.since && typeof body.since === "object" ? body.since : {}) as Record<string, unknown>;
      const mails: PeekMail[] = [];
      const cursors: Record<string, number> = {};
      for (const account of (await targetsOf(db, me, endpoint)).filter(a => mine.some(m => same(m, a)))) {
        const from = peekSince(since[account.toLowerCase()], now);
        cursors[account.toLowerCase()] = now;
        const token = await resolveAccessToken(session, same(account, me) ? null : account).catch(() => null);
        if (!token) continue;
        const q = `in:inbox is:unread after:${Math.floor(from / 1000)}`;
        const list = await fetchWithRetry(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${PEEK_MAX}&q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } }, 1, true);
        if (!list.ok) { logWarn("notify.peek.list", { status: list.status }); continue; }
        const ids = (((await list.json()) as { messages?: { id: string }[] }).messages || []).slice(0, PEEK_MAX).map(m => m.id);
        for (const id of ids) {
          const res = await fetchWithRetry(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?${liteMessageQuery()}`, { headers: { Authorization: `Bearer ${token}` } }, 1, true);
          if (!res.ok) continue;
          const m = parseMessageLite((await res.json()) as GmailMessage);
          // Gmail の after: は日の単位でまるめられることがあるので、受け取った時刻でも確かめる
          if ((m.internalDate ?? now) < from) continue;
          mails.push({ account, from: m.from, subject: m.subject });
        }
      }
      return NextResponse.json({ notification: buildNotification(mails), cursors });
    }
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (e) {
    logError("notify.post", {}, e);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
