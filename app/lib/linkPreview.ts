// リンクプレビュー（共通設定 uiPrefs.linkPreview。既定はオフ）の、画面とサーバーで共通の決まり（純粋関数。README §13.18）。
// ここで「取得してよい URL」を決め、本文からプレビューするリンクを選び、取得した HTML からタイトル・説明・画像を読む
import { decodeEntities } from "./htmlTree";

export type LinkPreview = { url: string; host: string; title: string; description?: string; image?: string };

export const MAX_PREVIEWS_PER_MAIL = 3;
export const MAX_PREVIEW_URL_LENGTH = 2000;
const BODY_SCAN_MAX = 100_000;
const LINKS_SCAN_MAX = 100;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 300;
const TAG_MAX = 4000;
const META_TAGS_MAX = 300;

const INTERNAL_SUFFIXES = ["localhost", "local", "internal", "intranet", "lan", "home", "corp", "arpa", "test", "invalid", "onion"];

// 外へ取りに行ってよい URL だけを返す（SSRF 対策）：http / https、既定のポート、ユーザー名なし、公開のドメイン名（IP アドレスの直書きは全部断る）
export function parsePublicUrl(raw: string): URL | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_PREVIEW_URL_LENGTH) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase().replace(/\.+$/, "");
  // URL は 0x7f.1 や 2130706433 のような書き方も 127.0.0.1 の形に直すので、直したあとの形を見る。IPv6 は [ ] 付き
  if (!host.includes(".") || host.startsWith("[")) return null;
  const tld = host.slice(host.lastIndexOf(".") + 1);
  if (/^\d+$/.test(tld) || INTERNAL_SUFFIXES.includes(tld)) return null;
  return u;
}

// 開いただけで何かが起きる・本人しか知らないはずの URL（配信停止・確認・パスワード再設定・ログイン用の長い合言葉など）は、自動では取りに行かない
const ACTION_WORD_PREFIXES = ["unsubscribe", "optout", "verif", "confirm", "activat", "reset", "password", "passwd", "token", "signin", "signup", "login", "logout", "invit", "rsvp", "magic"];
const ACTION_WORDS = new Set(["unsub", "auth", "oauth", "sso", "otp", "approve", "accept", "decline", "cancel", "delete", "remove", "key", "sig", "signature", "code", "secret", "session"]);
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function looksOpaque(value: string): boolean {
  if (UUID_RE.test(value)) return true;
  // 単語を - や _ でつないだ記事の URL は残す。区切りの無い長い英数字の並びは合言葉とみなす
  return value.split(/[-_.~+=%]/).some(c => c.length >= 20 && /[a-z]/i.test(c) && /\d/.test(c));
}

export function isSensitiveUrl(u: URL): boolean {
  const values = [...u.pathname.split("/"), ...[...u.searchParams].map(([, v]) => v)];
  if (values.some(looksOpaque)) return true;
  const words = [...u.pathname.split(/[^a-z0-9]+/i), ...[...u.searchParams].flatMap(([k, v]) => [k, v]).flatMap(s => s.split(/[^a-z0-9]+/i))]
    .map(w => w.toLowerCase());
  return /opt-out|sign-in|sign-up|log-in/i.test(u.pathname) || words.some(w => ACTION_WORDS.has(w) || ACTION_WORD_PREFIXES.some(p => w.startsWith(p)));
}

export function previewableUrl(raw: string): string | null {
  const u = parsePublicUrl(raw);
  if (!u || isSensitiveUrl(u)) return null;
  u.hash = "";
  return u.href;
}

// 1通の本文に見えているリンクから、プレビューするものを選ぶ（本文の URL → 本文に文字が出ている HTML のリンクの順。重なりなし・上限まで）
export function previewCandidates(body: string, htmlLinks: readonly { text: string; href: string }[] = []): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const url = previewableUrl(raw);
    if (url && !out.includes(url)) out.push(url);
  };
  const text = (body || "").slice(0, BODY_SCAN_MAX);
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    if (out.length >= MAX_PREVIEWS_PER_MAIL) return out;
    // 文の終わりの記号は URL に含めない（本文のリンク表示〔ui.tsx の BodyWithLinks〕と同じ）
    add(m[0].replace(/[.,;:!?)\]>'"。、，；：！？）]+$/, ""));
  }
  for (const l of htmlLinks.slice(0, LINKS_SCAN_MAX)) {
    if (out.length >= MAX_PREVIEWS_PER_MAIL) break;
    if (l.text && text.includes(l.text)) add(l.href);
  }
  return out;
}

// タグの終わりの > を探す（属性の値の中の > は飛ばす）。長すぎるタグは打ち切る
function tagEnd(html: string, from: number): number {
  const max = Math.min(html.length, from + TAG_MAX);
  let quote = "";
  for (let i = from; i < max; i++) {
    const c = html[i];
    if (quote) { if (c === quote) quote = ""; }
    else if ((c === '"' || c === "'") && html[i - 1] === "=") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

const clean = (s: string | undefined, max: number): string | undefined => {
  if (!s) return undefined;
  const t = decodeEntities(s).replace(/\s+/g, " ").trim();
  // 文字コードを読み違えたもの（�）は出さない
  if (!t || t.includes("�")) return undefined;
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

// <meta> と <title> だけを前から1回なめて読む（後戻りする正規表現を大きい文字列にかけない）
export function parsePreviewMeta(html: string): { title?: string; description?: string; image?: string } {
  const lower = html.toLowerCase();
  const meta = new Map<string, string>();
  let pos = 0;
  for (let n = 0; n < META_TAGS_MAX; n++) {
    const open = lower.indexOf("<meta", pos);
    if (open < 0) break;
    const end = tagEnd(html, open + 5);
    if (end < 0) { pos = open + 5; continue; }
    const attrs: Record<string, string> = {};
    for (const a of html.slice(open + 5, end).matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
    }
    const key = (attrs.property || attrs.name || "").toLowerCase();
    if (key && attrs.content && !meta.has(key)) meta.set(key, attrs.content);
    pos = end + 1;
  }
  let titleTag: string | undefined;
  const t = lower.indexOf("<title");
  if (t >= 0) {
    const start = tagEnd(html, t + 6);
    const close = start < 0 ? -1 : lower.indexOf("</title", start);
    if (close > start) titleTag = html.slice(start + 1, Math.min(close, start + 1 + TAG_MAX));
  }
  const image = meta.get("og:image:secure_url") || meta.get("og:image") || meta.get("og:image:url") || meta.get("twitter:image");
  return {
    title: clean(meta.get("og:title") || meta.get("twitter:title"), TITLE_MAX) || clean(titleTag, TITLE_MAX),
    description: clean(meta.get("og:description") || meta.get("twitter:description") || meta.get("description"), DESCRIPTION_MAX),
    image: image ? decodeEntities(image).trim() : undefined,
  };
}
