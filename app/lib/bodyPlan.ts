// 本文をまだ取っていないメールを、どうまとめて取るか（useBodyLoader.ts。README §11.1）。
// 同じスレッドで本文が未取得のメールが THREAD_FETCH_MIN 通以上あれば、threads.get（full。120ユニット）1回でまとめて取る
// （1通ずつ full で取ると60ユニットずつ）。それより少なければ、これまでどおり ID 指定（バッチ）で取る
import type { Email } from "../types/email";

export const THREAD_FETCH_MIN = 3;
// スレッド取得で1回に求めるメールの数（サーバーの only の上限と同じ）
export const THREAD_ONLY_MAX = 100;

export type BodyTask =
  | { kind: "thread"; account: string; threadId: string; emails: Email[] }
  | { kind: "ids"; account: string; emails: Email[] };

// emails：本文を取る対象（新しい順。取るもの以外・仮のメールは呼び出し側で除いてある）。
// アカウントごと・スレッドごとにまとめ、スレッドの塊（先に）→ ID 指定（新しい順に idsPerRequest 件ずつ）の順に返す
export function planBodyTasks(emails: Email[], defaultAccount: string, idsPerRequest: number): BodyTask[] {
  const byAccount = new Map<string, Email[]>();
  for (const e of emails) {
    const account = e.accountId || defaultAccount;
    const list = byAccount.get(account);
    if (list) list.push(e); else byAccount.set(account, [e]);
  }
  const tasks: BodyTask[] = [];
  for (const [account, list] of byAccount) {
    const byThread = new Map<string, Email[]>();
    for (const e of list) {
      if (!e.threadId) continue;
      const g = byThread.get(e.threadId);
      if (g) g.push(e); else byThread.set(e.threadId, [e]);
    }
    const viaThread = new Set<string>();
    for (const [threadId, group] of byThread) {
      if (group.length < THREAD_FETCH_MIN) continue;
      const chosen = group.slice(0, THREAD_ONLY_MAX);
      tasks.push({ kind: "thread", account, threadId, emails: chosen });
      chosen.forEach(e => viaThread.add(e.id));
    }
    const rest = list.filter(e => !viaThread.has(e.id));
    for (let i = 0; i < rest.length; i += idsPerRequest) tasks.push({ kind: "ids", account, emails: rest.slice(i, i + idsPerRequest) });
  }
  return tasks;
}
