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

// /api/auth/session の答えから、ログインが本当に切れたかを見分ける（2026-12-31 本人報告：混んでいるだけで「再ログインが必要です」が出た）。
// サーバーが答えた（200）うえでログインが無い・トークンを更新できないと言ったときだけ "expired"。
// 混んでいて断られた（5xx・429）・通信できない・中身が読めないときは "unknown"（ログインは切れたことにしない）
export type SessionCheck = "valid" | "expired" | "unknown";
export function checkSessionResponse(ok: boolean, body: unknown): SessionCheck {
  if (!ok) return "unknown";
  if (!body || typeof body !== "object") return "expired";
  const s = body as { user?: unknown; error?: unknown };
  if (!s.user) return "expired";
  return s.error === "RefreshAccessTokenError" ? "expired" : "valid";
}
// 確かめが返らないまま「読み込み中」で止まらないよう、待ちに上限を付ける（超えたら unknown として確かめ直す）
export const SESSION_CHECK_TIMEOUT_MS = 10_000;
export async function fetchSessionCheck(f: typeof fetch = fetch, timeoutMs: number = SESSION_CHECK_TIMEOUT_MS): Promise<SessionCheck> {
  try {
    const res = await f("/api/auth/session", { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    const body: unknown = await res.json().catch(() => undefined);
    return body === undefined ? "unknown" : checkSessionResponse(res.ok, body);
  } catch {
    return "unknown";
  }
}
