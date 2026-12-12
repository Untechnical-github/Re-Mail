// トップページを静的なファイルとして配るための処理（README §15.1）。ビルドのあと script/build-static-root.mjs が使う。
// トップページはブラウザで動くアプリで、サーバーで描くものに人ごとの内容が無いので、ビルドのときに一度だけ描いた HTML を
// Workers の静的アセットとして配る（Worker を起動せずに返せるので、ページの応答が速い）。
// CSP は nonce の代わりに、そのページのインラインスクリプトの SHA-256 ハッシュで許す（'unsafe-inline' は使わない）。
// ヘッダーは静的アセットの _headers ファイルで付ける。どれも、入力の長さに比例して前から1回なめるだけにする

export type InlineScript = { attrs: string; content: string };

// HTML の <script> のうち、src の無いもの（インラインスクリプト）の中身。大文字小文字は区別しない
export function extractInlineScripts(html: string): InlineScript[] {
  const out: InlineScript[] = [];
  const lower = html.toLowerCase();
  let pos = 0;
  for (;;) {
    const open = lower.indexOf("<script", pos);
    if (open < 0) break;
    const after = lower[open + 7];
    // <scriptx のような別のタグは飛ばす
    if (after !== ">" && after !== " " && after !== "\t" && after !== "\n" && after !== "\r" && after !== "/") { pos = open + 7; continue; }
    const tagEnd = lower.indexOf(">", open);
    if (tagEnd < 0) break;
    const close = lower.indexOf("</script", tagEnd + 1);
    if (close < 0) throw new Error("閉じていない <script> があります");
    const attrs = html.slice(open + 7, tagEnd);
    if (!/(^|\s)src\s*=/i.test(attrs)) out.push({ attrs, content: html.slice(tagEnd + 1, close) });
    pos = close + 8;
  }
  return out;
}

// Workers の静的アセットの _headers ファイルの1行の長さの上限（超えると Cloudflare が読まない）
export const HEADERS_LINE_MAX = 2000;

export type HeaderRule = { path: string; headers: { key: string; value: string }[] };

// _headers ファイルの中身。改行の入った値・長すぎる行は作らずに失敗させる（壊れたヘッダーで配らない）
export function buildHeadersFile(rules: HeaderRule[]): string {
  const lines: string[] = [];
  for (const rule of rules) {
    if (!rule.path.startsWith("/") || /[\r\n\s]/.test(rule.path)) throw new Error(`_headers のパスが正しくありません: ${rule.path}`);
    lines.push(rule.path);
    for (const { key, value } of rule.headers) {
      if (/[\r\n:]/.test(key) || /[\r\n]/.test(value)) throw new Error(`_headers に改行・区切りの入ったヘッダーがあります: ${key}`);
      const line = `  ${key}: ${value}`;
      if (line.length > HEADERS_LINE_MAX) throw new Error(`_headers の行が長すぎます（${key}: ${line.length} 文字。上限 ${HEADERS_LINE_MAX}）`);
      lines.push(line);
    }
  }
  return lines.join("\n") + "\n";
}

// 静的に配るトップページの HTML を確かめる：インラインスクリプトがある（形が変わっていない）・nonce が付いていない
// （nonce 付きの HTML は開くたびに描いたもので、静的に配ると nonce が漏れて使い回される）
export function assertStaticPageHtml(html: string): InlineScript[] {
  if (!/<html[\s>]/i.test(html)) throw new Error("トップページの HTML が見つかりません");
  const scripts = extractInlineScripts(html);
  if (scripts.length === 0) throw new Error("トップページにインラインスクリプトがありません（ページの形が変わった可能性）");
  if (scripts.some(s => /(^|\s)nonce\s*=/i.test(s.attrs))) throw new Error("静的に配るトップページに nonce が付いています（開くたびに描く形になっている）");
  return scripts;
}
