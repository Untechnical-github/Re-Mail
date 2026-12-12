// 画面から Gmail へ向かう /api/emails の要求の同時数を抑え、優先順に流す（README §13.1）。
// 起動直後は、一覧・差分・追加読み込み・下書き・sendAs・本文が同時に走り、Gmail の利用上限に触れて本文が取れなかった。
// 同時に投げる数を決め、チャットを開いて見ている本文（high）を、裏の追加読み込み・下書き・sendAs（low）より先に流す。
// 同じ優先度は投げた順。流れている要求は止めない（待ちの列だけを並べ替える）
export type GatePriority = "high" | "normal" | "low";
const ORDER: Record<GatePriority, number> = { high: 0, normal: 1, low: 2 };

export type RequestGate = {
  run<T>(priority: GatePriority, task: () => Promise<T>): Promise<T>;
  // 待っている数・流れている数（テスト・表示用）
  stats(): { running: number; waiting: number };
};

export function createRequestGate(limit: number): RequestGate {
  let running = 0;
  let seq = 0;
  const queue: { order: number; seq: number; start: () => void }[] = [];
  const pump = () => {
    while (running < limit && queue.length > 0) {
      queue.sort((a, b) => a.order - b.order || a.seq - b.seq);
      queue.shift()!.start();
    }
  };
  return {
    run<T>(priority: GatePriority, task: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        queue.push({
          order: ORDER[priority], seq: seq++,
          start: () => {
            running++;
            // task が同期で投げても、列を止めない
            Promise.resolve().then(task).then(resolve, reject).finally(() => { running--; pump(); });
          },
        });
        pump();
      });
    },
    stats: () => ({ running, waiting: queue.length }),
  };
}

// 同時に流す /api/emails の数。サーバーの1要求は Gmail へのバッチ（20件）なので、多く流すほど利用上限に近づく
export const EMAILS_API_CONCURRENCY = 4;
const gate = createRequestGate(EMAILS_API_CONCURRENCY);

export function gatedFetch(url: string, init: RequestInit | undefined, priority: GatePriority): Promise<Response> {
  return gate.run(priority, () => fetch(url, init));
}
export function gateStats() { return gate.stats(); }
