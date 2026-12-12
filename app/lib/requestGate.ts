// 画面から Gmail へ向かう /api/emails の要求の同時数と利用上限の配分を決め、優先順に流す（README §13.1）。
// 起動直後は、一覧・差分・追加読み込み・下書き・sendAs・本文が同時に走り、Gmail の利用上限（1ユーザー毎分のユニット数）に触れて本文が取れなかった。
// 1. 同時に投げる数を決める。
// 2. 待っている間は、チャットを開いて見ている本文（high）→ 一覧・差分・検索（normal）→ 裏の追加読み込み・下書き・sendAs・自動の取り直し（low）の順に流す。
// 3. アカウントごとに直近1分に使ったユニット数の見積もり（gmailQuota.ts）を持ち、**low** は枠を超えそうなら待つ。
//    high・normal は利用者が待っている取得なので止めない（ただし使った分は数える）。
// 見積もりは同じブラウザのタブ間では共有する（BroadcastChannel。無い環境ではこのタブの中だけ）。ほかの端末とは共有しない
import { createUsageLedger, createSharedLedger, createBroadcastTransport, estimateEmailsApiUsage, type UsageLedger } from "./gmailQuota";

export type GatePriority = "high" | "normal" | "low";
const ORDER: Record<GatePriority, number> = { high: 0, normal: 1, low: 2 };

export type GateUsage = { account: string; units: number };

export type RequestGate = {
  run<T>(priority: GatePriority, task: () => Promise<T>, usage?: GateUsage): Promise<T>;
  // 応答を見てから分かった使用量を足す（差分同期の新着の詳細など）
  charge(account: string, units: number): void;
  // 待っている数・流れている数（テスト・表示用）
  stats(): { running: number; waiting: number };
};

type Entry = { order: number; low: boolean; seq: number; account: string; units: number; start: () => void };

export function createRequestGate(limit: number, opts: { now?: () => number; ledger?: UsageLedger } = {}): RequestGate {
  const now = opts.now || Date.now;
  const ledger = opts.ledger || createUsageLedger();
  let running = 0;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const queue: Entry[] = [];
  const pump = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    while (running < limit && queue.length > 0) {
      queue.sort((a, b) => a.order - b.order || a.seq - b.seq);
      // 待たされるのは low だけ（枠を超えそうなとき）。待っている low を飛ばして、あとの要求を先に流す
      const t = now();
      const idx = queue.findIndex(e => !e.low || e.units === 0 || ledger.waitMs(e.account, e.units, t) === 0);
      if (idx < 0) break;
      const [e] = queue.splice(idx, 1);
      ledger.charge(e.account, e.units, t);
      e.start();
    }
    // 流せる枠が空いているのに low だけが待っているなら、枠が空く時刻にもう一度流す
    if (running < limit && queue.length > 0) {
      const t = now();
      const wait = Math.min(...queue.map(e => ledger.waitMs(e.account, e.units, t)));
      timer = setTimeout(() => { timer = null; pump(); }, Math.max(50, Number.isFinite(wait) ? wait : 1000));
    }
  };
  return {
    run<T>(priority: GatePriority, task: () => Promise<T>, usage?: GateUsage): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        queue.push({
          order: ORDER[priority], low: priority === "low", seq: seq++, account: usage?.account || "", units: usage?.units || 0,
          start: () => {
            running++;
            // task が同期で投げても、列を止めない
            Promise.resolve().then(task).then(resolve, reject).finally(() => { running--; pump(); });
          },
        });
        pump();
      });
    },
    charge: (account, units) => ledger.charge(account, units, now()),
    stats: () => ({ running, waiting: queue.length }),
  };
}

// 同時に流す /api/emails の数。サーバーの1要求は Gmail へのバッチ（20件）なので、多く流すほど利用上限に近づく
export const EMAILS_API_CONCURRENCY = 4;
// 使用量の見積もりは、同じブラウザのタブ間で共有する（共有できない環境ではこのタブの中だけ。gmailQuota.ts の createSharedLedger）
const gate = createRequestGate(EMAILS_API_CONCURRENCY, { ledger: createSharedLedger({ transport: createBroadcastTransport() }) });

export function gatedFetch(url: string, init: RequestInit | undefined, priority: GatePriority): Promise<Response> {
  return gate.run(priority, () => fetch(url, init), estimateEmailsApiUsage(url));
}
// 応答を見てから分かった使用量を足す。account はそのアカウントのアドレス（セッションのアカウントは ""）
export function chargeUnits(account: string, units: number): void { gate.charge(account.trim().toLowerCase(), units); }
export function gateStats() { return gate.stats(); }
