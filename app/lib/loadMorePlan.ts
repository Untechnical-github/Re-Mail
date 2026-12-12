// チャット一覧の追加読み込み（useLoadMore.ts）で、どのアカウントを今読むか・失敗したアカウントをいつ取り直すかの決め方（README §13.6）。
// 以前は全アカウントを同時に読み、全部失敗すると「メールが読み込めませんでした。」を出したまま止まっていた（取り直す手段が無かった）。
// 今は、いま見ているタブのアカウントだけを読み、失敗したアカウントは待ち時間を延ばして取り直し、回数を使い切ったときだけ知らせて、あとで自動で戻す

// 連続で失敗してよい回数。使い切ったら知らせて、FAILURE_RESET_MS のあとにやり直す
export const MAX_LOAD_FAILURES = 4;
export const FAILURE_RESET_MS = 60_000;

// 一覧が画面を埋めないとき、スクロールを待たずに自動で読むページ数（アカウントごと。1ページ100通）。使い切ったら止め、
// 続きはスクロール・「さらに読み込む」で読む（見えていない分を裏で読み続けて Gmail の利用上限を使わない）
export const AUTO_PAGES_PER_ACCOUNT = 2;

export type LoadFailure = { count: number; until: number };

// 失敗したあと、次に読むまでの待ち（3秒・6秒・12秒…。最大30秒。Gmail の利用上限は十数秒で戻ることが多い）
export function failureCooldownMs(count: number): number {
  return Math.min(30_000, 3_000 * Math.pow(2, Math.max(0, count - 1)));
}

export function recordFailure(prev: LoadFailure | undefined, now: number): LoadFailure {
  const count = (prev?.count || 0) + 1;
  return { count, until: now + failureCooldownMs(count) };
}

// 自動で読めるアカウントだけに絞る（manual：スクロール・ボタンのときは絞らない）。autoPages：アカウントごとに自動で読んだページ数
export function limitAutoAccounts(due: string[], autoPages: Record<string, number | undefined>, manual: boolean): string[] {
  return manual ? due : due.filter(a => (autoPages[a] || 0) < AUTO_PAGES_PER_ACCOUNT);
}

export type LoadMorePlan = {
  // いま読むアカウント
  due: string[];
  // 待っているアカウントがあるとき、いちばん早く読めるまでのミリ秒
  waitMs: number | null;
  // 失敗の回数を使い切ったアカウントがあるか（知らせる）
  gaveUp: boolean;
};

// tabAccounts：いま見ているタブのアカウント（一覧を埋めるために読むのは、このタブに出るチャットを持つアカウントだけ）。
// tokens：アカウントごとの続きの位置（無い・null は続きが無い）
export function planLoadMore(input: { tokens: Record<string, string | null | undefined>; tabAccounts: string[]; failures: Record<string, LoadFailure | undefined>; now: number }): LoadMorePlan {
  const due: string[] = [];
  let waitMs: number | null = null;
  let gaveUp = false;
  for (const account of input.tabAccounts) {
    if (!input.tokens[account]) continue;
    const f = input.failures[account];
    if (!f) { due.push(account); continue; }
    if (f.count >= MAX_LOAD_FAILURES) { gaveUp = true; continue; }
    if (input.now >= f.until) due.push(account);
    else waitMs = Math.min(waitMs ?? Infinity, f.until - input.now);
  }
  return { due, waitMs, gaveUp };
}
