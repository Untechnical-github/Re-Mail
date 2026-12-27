// ログイン切れ・権限なしのときの案内（2026-12-27 本人指示）。通知文は出さず、ログイン画面に移って次の1行だけで案内する
export type ReloginReason = "expired" | "scope";
export type ReloginRequest = { account: string; reason: ReloginReason };

export const RELOGIN_EXPIRED = "再ログインが必要です";
export const RELOGIN_SCOPE = "再ログインと権限の同意が必要です";
export const reloginMessage = (reason: ReloginReason) => (reason === "scope" ? RELOGIN_SCOPE : RELOGIN_EXPIRED);

// 待っている案内の上限（アカウントの数より多くはならないが、念のため）
export const MAX_RELOGIN_QUEUE = 20;

// 案内の列に足す。同じアカウントがもう並んでいれば足さない（ログインし直せば権限も同意し直すので、権限なしを優先して1つにまとめる）
export function enqueueRelogin(queue: ReloginRequest[], req: ReloginRequest): ReloginRequest[] {
  const key = req.account.toLowerCase();
  const i = queue.findIndex(q => q.account.toLowerCase() === key);
  if (i >= 0) {
    if (req.reason === "scope" && queue[i].reason !== "scope") return queue.map((q, j) => (j === i ? { ...q, reason: "scope" } : q));
    return queue;
  }
  if (queue.length >= MAX_RELOGIN_QUEUE) return queue;
  return [...queue, req];
}

// ログイン画面で再ログインを案内するために、読み込み直す前に残しておく印（中身は理由だけ。アドレスは置かない）
export const RELOGIN_FLAG_KEY = "remail:relogin";
export const parseReloginFlag = (v: string | null): ReloginReason | null => (v === "expired" || v === "scope" ? v : null);
