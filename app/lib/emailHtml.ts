// HTML メールを iframe で表示する前の下ごしらえ（純粋関数）。
// リモートの画像・CSS・フォントは、読み込んだ時点で送信者に「開封した・いつ・どこで」が伝わる（トラッキング）ので、
// 利用者が「画像を表示」を押すまで読み込ませない（絶対ルール1）。CSP で塞ぐので、書き方の抜け道があっても通らない

// リモートの読み込みを塞ぐ／許す CSP。スクリプトはどちらでも動かさない（iframe の sandbox でも止めている）
export function emailCsp(allowRemote: boolean): string {
  return allowRemote
    ? "default-src 'none'; img-src * data: blob: cid:; style-src * 'unsafe-inline'; font-src * data:; media-src * data: blob:"
    : "default-src 'none'; img-src data: blob: cid:; style-src 'unsafe-inline'; font-src data:; media-src data: blob:";
}

// 「画像を表示」ボタンを出すかどうか。リモートの画像・背景・スタイルシートを含むか
export function hasRemoteContent(html: string): boolean {
  const s = html.length > 2_000_000 ? html.slice(0, 2_000_000) : html;
  return /<img\b[^>]*?\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//i.test(s)
    || /\burl\(\s*["']?\s*(?:https?:)?\/\//i.test(s)
    || /\bbackground\s*=\s*["']?\s*(?:https?:)?\/\//i.test(s)
    || /<link\b[^>]*?\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i.test(s);
}

// 本文の cid: の参照を、取得した画像（data: URL）に置き換える。
// images のキーは Content-ID を小文字にしたもの。見つからない参照はそのまま残す。
// cid: の後ろは引用符・空白・括弧・> までを1回なめるだけなので、巨大な入力でも後戻りしない
export function replaceCidImages(html: string, images: Record<string, string>): string {
  if (Object.keys(images).length === 0) return html;
  return html.replace(/cid:([^"'\s)>]{1,500})/gi, (whole, id: string) => {
    let key = id.toLowerCase();
    if (!(key in images)) {
      try { key = decodeURIComponent(id).toLowerCase(); } catch { return whole; }
    }
    return images[key] ?? whole;
  });
}

const BASE_STYLE =
  '<style>*{box-sizing:border-box;}*{-webkit-user-select:text!important;user-select:text!important;-webkit-touch-callout:default!important;}img{-webkit-user-drag:auto!important;}img{max-width:100%;height:auto;}body{margin:0;padding:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;word-break:break-word;opacity:0;transform-origin:0 0;will-change:transform;}</style>';

// <meta http-equiv="refresh"> は iframe の中を外部の URL へ移動させられる（CSP では止まらない）ので取り除く
// （<meta …> を1つずつ切り出してから中身を見る。タグ全体を1つの正規表現で探すと、巨大なタグで後戻りが爆発する）
function stripRefresh(raw: string): string {
  return raw.replace(/<meta\b[^>]*>/gi, (tag) => (/http-equiv\s*=\s*["']?\s*refresh/i.test(tag) ? "" : tag));
}

// iframe の srcDoc に入れる HTML を作る。CSP はほかの何より先に効くよう、head の先頭に入れる
export function prepareEmailHtml(raw: string, allowRemote: boolean): string {
  const cleaned = stripRefresh(raw);
  const inject =
    `<meta http-equiv="Content-Security-Policy" content="${emailCsp(allowRemote)}">` +
    '<base target="_blank">' +
    BASE_STYLE;
  if (/<head[\s>]/i.test(cleaned)) {
    return cleaned.replace(/(<head[^>]*>)/i, `$1${inject}`);
  }
  return `<!DOCTYPE html><html><head>${inject}</head><body>${cleaned}</body></html>`;
}

// 印刷用の最小のスタイル（表示用の opacity:0 などは持ち込まない）
const PRINT_STYLE = '<style>img{max-width:100%;height:auto;}body{margin:0;}@page{margin:16mm;}</style>';

// 印刷する HTML を作る。見た目を保つため本文の HTML をそのまま使い、CSP（表示と同じ allowRemote）を head の先頭に入れ、
// 見出し（headerHtml。呼ぶ側で escape 済み）を body の先頭に差し込む。head が無ければ包む
export function preparePrintHtml(raw: string, allowRemote: boolean, headerHtml: string): string {
  const cleaned = stripRefresh(raw);
  const inject = `<meta http-equiv="Content-Security-Policy" content="${emailCsp(allowRemote)}"><base target="_blank">${PRINT_STYLE}`;
  const hasHead = /<head[\s>]/i.test(cleaned);
  const hasBody = /<body[\s>]/i.test(cleaned);
  if (!hasHead && !hasBody) return `<!DOCTYPE html><html><head>${inject}</head><body>${headerHtml}${cleaned}</body></html>`;
  // head が無く body だけあるときは、body の前に head を足す（CSP を先に効かせる）
  const withHead = hasHead ? cleaned.replace(/(<head[^>]*>)/i, (m) => m + inject) : cleaned.replace(/<body[\s>]/i, (m) => `<head>${inject}</head>${m}`);
  if (hasBody) return withHead.replace(/<body[^>]*>/i, (m) => m + headerHtml);
  // body が無く head だけのとき
  return withHead.replace(/<\/head>/i, (m) => `${m}<body>${headerHtml}`);
}
