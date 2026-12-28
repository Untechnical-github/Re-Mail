// 読み込みの知らせと、読み込めるまでの取り直し（2026-12-27 本人指示）。読み込み中は「読み込み中」、
// 取り直しても読めなかったときだけ「〇〇の読み込みに失敗しました」と「再試行」を出す（対象は画面で分かる短い名前。2026-12-28 本人指示）
export const LOADING = "読み込み中";
export const loadFailed = (target: string) => `${target}の読み込みに失敗しました`;
export const RETRY = "再試行";

// 取り直すまでの待ち（回数の上限。使い切ったら読めなかったと知らせ、「再試行」を待つ）。Gmail の利用量を増やしすぎないよう少しずつ延ばす
export const LOAD_RETRY_DELAYS_MS = [1000, 3000, 8000] as const;

// 読めるまで取り直す。done が true（読めた・取り直しても変わらない失敗＝ログイン切れなど）なら止める。
// stop が true になったら（画面を閉じたなど）、そこで止めて最後の結果を返す
export async function loadWithRetry<T>(
  attempt: () => Promise<T>,
  done: (r: T) => boolean,
  opts: { delays?: readonly number[]; sleep?: (ms: number) => Promise<void>; stop?: () => boolean } = {},
): Promise<T> {
  const delays = opts.delays ?? LOAD_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  let r = await attempt();
  for (const ms of delays) {
    if (done(r) || opts.stop?.()) return r;
    await sleep(ms);
    if (opts.stop?.()) return r;
    r = await attempt();
  }
  return r;
}

// 取り直せば読めるかもしれない失敗（通信できない＝0・時間切れ・利用上限・サーバーの一時的な失敗）。ログイン切れ・権限なし・見つからないは取り直さない
export const isRetryableStatus = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;

// 読み込みの取得を、読めるまで取り直す（通信できないときは null）。読めた・取り直しても変わらない失敗ならその応答を返す
export function fetchUntilLoaded(
  fetcher: () => Promise<Response>,
  opts: { delays?: readonly number[]; sleep?: (ms: number) => Promise<void>; stop?: () => boolean } = {},
): Promise<Response | null> {
  return loadWithRetry(() => fetcher().catch(() => null), r => !!r && !isRetryableStatus(r.status), opts);
}
