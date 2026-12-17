// 転送先アドレス一覧（users.settings.forwardingAddresses.list）の応答の読み取りと失敗の分類。
// 公式には gmail.modify / gmail.settings.basic で読める。転送先が1件も無いアカウントでは
// forwardingAddresses 自体が返らないことがあるので、空の一覧として扱う（読み込み失敗と区別する）。
import { gmailErrorReason, isRateLimitReason } from "./sendVerify";

export type ForwardingAddress = { email: string; verified: boolean };

// Gmail の応答から転送先を取り出す。形が違うものは捨てる
export function parseForwardingAddresses(data: unknown): ForwardingAddress[] {
  const list = (data as { forwardingAddresses?: unknown } | null)?.forwardingAddresses;
  if (!Array.isArray(list)) return [];
  const out: ForwardingAddress[] = [];
  const seen = new Set<string>();
  for (const item of list.slice(0, 100)) {
    const a = item as { forwardingEmail?: unknown; verificationStatus?: unknown } | null;
    if (!a || typeof a.forwardingEmail !== "string" || a.forwardingEmail.length > 320) continue;
    const email = a.forwardingEmail.trim();
    if (!email || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    out.push({ email, verified: a.verificationStatus === "accepted" });
  }
  return out;
}

export type ForwardingFailure = "scope" | "reauth" | "empty" | "error";

// Gmail の失敗応答の分類。
// - 401：ログイン切れ
// - 403 の権限不足：再ログインで同意し直す
// - 404 / 400 failedPrecondition：転送先が未登録のアカウントで返ることがあるため、空の一覧として扱う
// - それ以外（利用上限・一時的な障害など）：読み込み失敗
export function classifyForwardingFailure(status: number, body: unknown): ForwardingFailure {
  if (status === 401) return "reauth";
  const reason = gmailErrorReason(body);
  const err = (body as { error?: { status?: string; details?: { reason?: string }[] } } | null)?.error;
  const detail = err?.details?.find(d => d?.reason)?.reason;
  if (status === 403 && !isRateLimitReason(reason)
    && (reason === "insufficientPermissions" || detail === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" || err?.status === "PERMISSION_DENIED")) return "scope";
  if (status === 404) return "empty";
  if (status === 400 && (reason === "failedPrecondition" || err?.status === "FAILED_PRECONDITION")) return "empty";
  return "error";
}
