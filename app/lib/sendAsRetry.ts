// 差出人の設定（sendAs 一覧と署名）が読めなかったときの読み直し。確認は出さず、読めるまで間隔をあけて読み直す。
// 対象が変わったら（チャットを移った・返信元を選び直した）shouldContinue が false を返し、そこでやめる。

export const SENDAS_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];

// n 回目（0 始まり）の失敗のあとに待つ時間。最後の値で頭打ち（Gmail の利用上限が戻るのを待ちつつ、呼び出しを増やしすぎない）
export function sendAsRetryDelay(failures: number): number {
  const i = Math.max(0, Math.floor(failures));
  return SENDAS_RETRY_DELAYS_MS[Math.min(i, SENDAS_RETRY_DELAYS_MS.length - 1)];
}

// 読めたら一覧を返す。読めなければ待って読み直す。やめたとき（shouldContinue が false）は null
export async function loadSendAsUntilReady<T>(
  load: () => Promise<T[] | null>,
  shouldContinue: () => boolean,
  opts: { sleep?: (ms: number) => Promise<void>; onWait?: (failures: number) => void } = {},
): Promise<T[] | null> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  for (let failures = 0; ; failures++) {
    if (!shouldContinue()) return null;
    const list = await load();
    if (!shouldContinue()) return null;
    if (list) return list;
    opts.onWait?.(failures);
    await sleep(sendAsRetryDelay(failures));
  }
}
