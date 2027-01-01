// 配信停止（List-Unsubscribe ヘッダー。RFC 2369・8058。README §13.23）。どれを使うかの判定と、ワンクリックの POST（サーバーだけで使う。/api/unsubscribe）。
// 優先は ワンクリック（List-Unsubscribe-Post があり https の URL）→ mailto → https の URL（新しいタブで開く）。
// ヘッダーの値・URL・宛先はログに出さず、保存もしない（画面の端末内キャッシュのメールに載るだけ）
import { parsePublicUrl } from "./linkPreview";

export const MAX_UNSUBSCRIBE_LENGTH = 2000;
export const UNSUBSCRIBE_TIMEOUT_MS = 8000;
const MAX_ITEMS = 10;
const MAX_MAILTO_BODY = 1000;
const MAX_MAILTO_SUBJECT = 200;
const ADDRESS_RE = /^[^\s@<>,;"()[\]\\]{1,64}@[A-Za-z0-9.-]{1,255}$/;

export type UnsubscribeAction =
  | { kind: "post"; url: string }
  | { kind: "mailto"; to: string; subject: string; body: string }
  | { kind: "open"; url: string };

// List-Unsubscribe-Post が「List-Unsubscribe=One-Click」か
export const isOneClick = (post: string | undefined): boolean => /^\s*List-Unsubscribe\s*=\s*One-Click\s*$/i.test(post || "");

// 長さを切ったヘッダーの値（画面の保存・端末のキャッシュに載せる分）
export const clipUnsubscribe = (value: string | undefined): string | undefined => {
  const v = (value || "").trim();
  return v && v.length <= MAX_UNSUBSCRIBE_LENGTH ? v : undefined;
};

// 決められた上限の中で <...> を拾う（後戻りする正規表現は使わない）
function bracketed(raw: string): string[] {
  const out: string[] = [];
  let at = 0;
  while (out.length < MAX_ITEMS) {
    const open = raw.indexOf("<", at);
    if (open < 0) break;
    const close = raw.indexOf(">", open + 1);
    if (close < 0) break;
    const v = raw.slice(open + 1, close).trim();
    if (v) out.push(v);
    at = close + 1;
  }
  return out;
}

function httpsUrl(raw: string): string | null {
  const u = parsePublicUrl(raw);
  return u && u.protocol === "https:" ? u.href : null;
}

function mailtoOf(raw: string): { to: string; subject: string; body: string } | null {
  if (!/^mailto:/i.test(raw)) return null;
  const rest = raw.slice(7);
  const q = rest.indexOf("?");
  let to: string;
  const params = new URLSearchParams(q < 0 ? "" : rest.slice(q + 1));
  try { to = decodeURIComponent(q < 0 ? rest : rest.slice(0, q)).trim(); } catch { return null; }
  if (!ADDRESS_RE.test(to)) return null;
  // 宛先は1つだけ（配信停止の依頼に Cc などは付けない）
  const subject = (params.get("subject") || "").replace(/[\r\n]+/g, " ").slice(0, MAX_MAILTO_SUBJECT);
  const body = (params.get("body") || "").slice(0, MAX_MAILTO_BODY);
  return { to, subject, body };
}

export function pickUnsubscribe(header: string | undefined, post: string | undefined): UnsubscribeAction | null {
  const value = clipUnsubscribe(header);
  if (!value) return null;
  const items = bracketed(value);
  const urls = items.map(httpsUrl).filter((u): u is string => !!u);
  if (isOneClick(post) && urls.length > 0) return { kind: "post", url: urls[0] };
  for (const item of items) {
    const m = mailtoOf(item);
    if (m) return { kind: "mailto", ...m };
  }
  return urls.length > 0 ? { kind: "open", url: urls[0] } : null;
}

// ワンクリックの POST（RFC 8058）。転送はたどらない（2xx だけを成功とする）。Cookie・利用者を見分ける情報は送らない
export async function postOneClick(raw: string, opts: { fetch?: typeof fetch; selfHost?: string; timeoutMs?: number } = {}): Promise<boolean> {
  const url = httpsUrl(raw);
  if (!url || new URL(url).hostname === opts.selfHost) return false;
  const doFetch = opts.fetch || ((input, init) => fetch(input, init));
  try {
    const res = await doFetch(url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? UNSUBSCRIBE_TIMEOUT_MS),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
    void res.body?.cancel().catch(() => {});
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

// 配信停止の入口が取れるメールか（アクションバーに「配信停止」を出す条件）
export function hasUnsubscribe(email: { listUnsubscribe?: string; oneClick?: boolean }): boolean {
  return !!pickUnsubscribe(email.listUnsubscribe, email.oneClick ? "List-Unsubscribe=One-Click" : undefined);
}
