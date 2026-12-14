// リンクプレビューの取得（サーバーだけで使う。/api/link-preview）。画面から直接つながないので、リンク先に利用者の IP アドレスは伝わらない。
// SSRF 対策：行き先は転送のたびに parsePublicUrl で確かめる・転送は回数まで・全体の時間と応答の大きさに上限・Content-Type を確かめる。
// Cookie・Referer・利用者を見分ける情報は送らない。失敗はすべて null（画面は普通のリンクのまま）で、URL はログに出さない。
// DNS の引き先が内部アドレスかはここでは調べられない（Workers の fetch は公開の網にしか出ない。wrangler.json の global_fetch_strictly_public）
import { isSensitiveUrl, parsePreviewMeta, parsePublicUrl, type LinkPreview } from "./linkPreview";

export const PREVIEW_TIMEOUT_MS = 5000;
export const MAX_REDIRECTS = 3;
export const MAX_HTML_BYTES = 512 * 1024;
export const MAX_IMAGE_BYTES = 500 * 1024;
const HTML_TYPES = ["text/html", "application/xhtml+xml"];
// SVG は中にスクリプトを持てるので入れない
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

type Options = { fetch?: typeof fetch; selfHost?: string; timeoutMs?: number };
type Context = { fetch: typeof fetch; selfHost: string; signal: AbortSignal };

const mediaType = (res: Response) => (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
const discard = (res: Response) => { void res.body?.cancel().catch(() => {}); };

// 転送を自分でたどり、行き先を毎回確かめる。page は本文のリンク（何かが起きる URL へは転送先でも行かない）
async function follow(start: string, accept: string, page: boolean, ctx: Context): Promise<{ res: Response; url: URL } | null> {
  let next = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = parsePublicUrl(next);
    if (!url || url.hostname === ctx.selfHost || (page && isSensitiveUrl(url))) return null;
    const res = await ctx.fetch(url.href, {
      redirect: "manual",
      signal: ctx.signal,
      headers: { Accept: accept, "User-Agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)" },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      discard(res);
      if (!location) return null;
      next = new URL(location, url).href;
      continue;
    }
    if (res.status !== 200) { discard(res); return null; }
    return { res, url };
  }
  return null;
}

// 上限まで読む。truncate は超えた分を捨てて先頭を使い（HTML の head は先頭にある）、そうでなければ超えたら null（画像は欠けると壊れる）
async function readLimited(res: Response, max: number, truncate: boolean): Promise<Uint8Array | null> {
  if (!truncate && Number(res.headers.get("content-length") || 0) > max) { discard(res); return null; }
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size <= max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  if (size > max) {
    void reader.cancel().catch(() => {});
    if (!truncate) return null;
  }
  const out = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const c of chunks) {
    const part = c.subarray(0, out.length - at);
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

// Content-Type か <meta> の文字コードで読む（日本語のページの Shift_JIS・EUC-JP）。読めない名前なら UTF-8
function decodeHtml(bytes: Uint8Array, contentType: string): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const label = /charset\s*=\s*["']?([\w-]{1,32})/i.exec(contentType)?.[1] || /charset\s*=\s*["']?([\w-]{1,32})/i.exec(head)?.[1] || "utf-8";
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

async function fetchImage(src: string, ctx: Context): Promise<string | undefined> {
  try {
    const got = await follow(src, IMAGE_TYPES.join(","), false, ctx);
    if (!got) return undefined;
    const type = mediaType(got.res);
    if (!IMAGE_TYPES.includes(type)) { discard(got.res); return undefined; }
    const bytes = await readLimited(got.res, MAX_IMAGE_BYTES, false);
    if (!bytes || bytes.length === 0) return undefined;
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(bin)}`;
  } catch {
    return undefined;
  }
}

export async function fetchLinkPreview(raw: string, opts: Options = {}): Promise<LinkPreview | null> {
  const ctx: Context = {
    // Workers の fetch はオブジェクトのメソッドとして呼ぶと失敗する（Illegal invocation）ので、包んで渡す
    fetch: opts.fetch || ((input, init) => fetch(input, init)),
    selfHost: opts.selfHost || "",
    signal: AbortSignal.timeout(opts.timeoutMs ?? PREVIEW_TIMEOUT_MS),
  };
  try {
    const got = await follow(raw, HTML_TYPES.join(","), true, ctx);
    if (!got) return null;
    if (!HTML_TYPES.includes(mediaType(got.res))) { discard(got.res); return null; }
    const bytes = await readLimited(got.res, MAX_HTML_BYTES, true);
    if (!bytes) return null;
    const meta = parsePreviewMeta(decodeHtml(bytes, got.res.headers.get("content-type") || ""));
    if (!meta.title) return null;
    let image: string | undefined;
    if (meta.image) {
      try { image = await fetchImage(new URL(meta.image, got.url).href, ctx); } catch { /* 画像の URL が壊れているときは画像なし */ }
    }
    return { url: raw, host: got.url.hostname, title: meta.title, description: meta.description, image };
  } catch {
    return null;
  }
}
