// アカウント追加（/api/accounts/connect）から戻ったときのURLの印。画面は1回だけ読んで、URLから外す（2026-12-31 本人指示）
export const ACCOUNT_LINK_FAILED = "アカウントの追加に失敗しました";
export const ACCOUNT_LINK_ERROR_PARAM = "accountLinkError";
export const ACCOUNT_LINKED_PARAM = "accountLinked";

// 印があれば、失敗かどうかと、印を外したあとの検索部分（先頭の ? 付き。残りが無ければ空）を返す。印が無ければ null
export function readAccountLinkReturn(search: string): { failed: boolean; rest: string } | null {
  const p = new URLSearchParams(search);
  const failed = p.has(ACCOUNT_LINK_ERROR_PARAM);
  if (!failed && !p.has(ACCOUNT_LINKED_PARAM)) return null;
  p.delete(ACCOUNT_LINK_ERROR_PARAM);
  p.delete(ACCOUNT_LINKED_PARAM);
  const rest = p.toString();
  return { failed, rest: rest ? `?${rest}` : "" };
}
