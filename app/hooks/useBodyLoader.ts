// 本文をまだ取っていないメール（Email.partial。一覧の軽い取得・端末のキャッシュ）の本文を取る（README §11.1・§13.5）。
// チャットを開いたとき（useMailApp.ts）・本文で判断する操作（フィルター・検索・転送・コピー）の前に呼ぶ。
// 同じメールを同時に二度取らない。取れなかったものは少し間をあけるまで取り直さない（Gmail の利用上限を使い切らないため）
import { useRef } from "react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import { mailIdentity, mergeEmails } from "../lib/historySync";
import { logWarn } from "../lib/safeLog";
import { gatedFetch } from "../lib/requestGate";
import { planBodyTasks, type BodyTask } from "../lib/bodyPlan";
import type { SetState } from "./mailAppTypes";

// ids= で1回に取る数。サーバーの1回のバッチ（20件）にそろえ、新しいメールから順に出せるようにする
// （50件だと3回分のバッチが終わるまで1通も画面に出なかった）
const IDS_PER_REQUEST = 20;
// 取れなかったメールを次に取りにいくまでの間
const FAILED_RETRY_MS = 30_000;

// rateLimited：取れなかった理由に Gmail の利用上限が含まれる（待てば取れる）
export type BodyLoadResult = { loaded: Email[]; failed: Email[]; rateLimited: boolean };

// 取った結果：本文を取れたメール・Gmail から消えていた（"missing"）・取れなかった（null）
type Fetched = Email | "missing" | null;

export function useBodyLoader({ session, setEmails }: {
  session: Session | null;
  setEmails: SetState<Email[]>;
}) {
  const inFlightRef = useRef(new Map<string, Promise<Fetched>>());
  const failedAtRef = useRef(new Map<string, number>());

  // task：スレッド単位（同じスレッドで未取得が3通以上。threads.get 1回）か、ID 指定（バッチ）か（lib/bodyPlan.ts）
  const fetchChunk = async (task: BodyTask, onRateLimited: () => void): Promise<Map<string, Fetched>> => {
    const { account, emails: chunk } = task;
    const myEmail = session?.user?.email || "";
    const out = new Map<string, Fetched>();
    try {
      const params = task.kind === "thread"
        ? new URLSearchParams({ thread: task.threadId, only: chunk.map(e => e.id).join(",") })
        : new URLSearchParams({ ids: chunk.map(e => e.id).join(",") });
      if (account !== myEmail) params.append("accountEmail", account);
      // チャットを開いて見ている本文は、裏の追加読み込み・下書き・sendAs より先に流す（requestGate.ts）
      const res = await gatedFetch(`/api/emails?${params.toString()}`, { cache: "no-store" }, "high");
      if (!res.ok) { logWarn("bodies.fetch", { status: res.status, count: chunk.length }); if (res.status === 429 || res.status >= 500) onRateLimited(); return out; }
      const data = (await res.json()) as { messages?: Email[]; missing?: string[]; rateLimited?: boolean };
      if (data.rateLimited) onRateLimited();
      const fetched = (data.messages || []).map(m => ({ ...m, accountId: account }));
      const missing = new Set(data.missing || []);
      for (const m of fetched) out.set(mailIdentity(m, myEmail), m);
      for (const e of chunk) if (missing.has(e.id)) out.set(mailIdentity(e, myEmail), "missing");
      if (fetched.length > 0 || missing.size > 0) {
        // Gmail から消えていたメールは一覧からも外す（そのアカウントのものだけ）
        setEmails(prev => mergeEmails(prev, fetched, myEmail).filter(e => !(missing.has(e.id) && (e.accountId || myEmail) === account)));
      }
    } catch (e) {
      logWarn("bodies.fetch", { count: chunk.length }, e);
    }
    return out;
  };

  // 本文を取る。返す loaded は本文を取れたメール（このとき画面の一覧も入れ替わっている）、failed は取れなかったもの
  const loadBodies = async (emails: Email[], opts: { force?: boolean } = {}): Promise<BodyLoadResult> => {
    const myEmail = session?.user?.email || "";
    const now = Date.now();
    const seen = new Set<string>();
    const waits: { email: Email; promise: Promise<Fetched> }[] = [];
    const skipped: Email[] = [];
    let rateLimited = false;
    const toFetch: Email[] = [];
    // 新しいメールから取る（画面に見えるのは新しいほうなので、先に埋まる）
    const ordered = [...emails].sort((a, b) => (new Date(b.date).getTime() || 0) - (new Date(a.date).getTime() || 0));
    for (const e of ordered) {
      if (!e.partial || e.id.startsWith("fake-")) continue;
      const key = mailIdentity(e, myEmail);
      if (seen.has(key)) continue;
      seen.add(key);
      const running = inFlightRef.current.get(key);
      if (running) { waits.push({ email: e, promise: running }); continue; }
      const failedAt = failedAtRef.current.get(key);
      if (!opts.force && failedAt && now - failedAt < FAILED_RETRY_MS) { skipped.push(e); continue; }
      toFetch.push(e);
    }
    // 同じスレッドで未取得が3通以上ならスレッド単位、それ以外は ID 指定（lib/bodyPlan.ts）。
    // アカウントごとに順に取る（同時に投げる数を増やさない）。前の分が終わってから次の分を投げる。失敗したものは failed になり、自動の取り直しに乗る
    const chains = new Map<string, Promise<unknown>>();
    for (const task of planBodyTasks(toFetch, myEmail, IDS_PER_REQUEST)) {
      const chunkPromise = (chains.get(task.account) || Promise.resolve()).then(() => fetchChunk(task, () => { rateLimited = true; }));
      chains.set(task.account, chunkPromise);
      for (const e of task.emails) {
        const key = mailIdentity(e, myEmail);
        const p = chunkPromise.then(map => map.get(key) ?? null).finally(() => inFlightRef.current.delete(key));
        inFlightRef.current.set(key, p);
        waits.push({ email: e, promise: p });
      }
    }
    const loaded: Email[] = [];
    const failed: Email[] = [...skipped];
    await Promise.all(waits.map(async ({ email, promise }) => {
      const got = await promise.catch(() => null);
      const key = mailIdentity(email, myEmail);
      // 消えていたものは一覧から外したので、失敗に数えない
      if (got === "missing") { failedAtRef.current.delete(key); return; }
      if (got) { loaded.push(got); failedAtRef.current.delete(key); return; }
      failedAtRef.current.set(key, Date.now());
      failed.push(email);
    }));
    return { loaded, failed, rateLimited };
  };

  return { loadBodies };
}
