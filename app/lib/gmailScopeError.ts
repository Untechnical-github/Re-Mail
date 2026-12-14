// Gmail の応答が「権限が足りない」（gmail.settings.basic に同意する前のアカウント）か。画面は再ログインを促す（ほかの機能は止めない）。
// /api/emails（フィルター・転送先）と /api/gmail-settings で共通に使う
import { gmailErrorReason, isRateLimitReason } from "./sendVerify";

export async function isScopeMissing(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  const body = await res.clone().json().catch(() => null) as { error?: { status?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] } } | null;
  const reason = gmailErrorReason(body);
  const detail = body?.error?.details?.find(d => d?.reason)?.reason;
  return reason === "insufficientPermissions" || detail === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" || body?.error?.status === "PERMISSION_DENIED" && !isRateLimitReason(reason);
}
