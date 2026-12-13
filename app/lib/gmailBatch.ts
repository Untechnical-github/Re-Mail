// Gmail のバッチ取得（複数の messages.get を1回の HTTP にまとめる。README §11.1）。
// 1件ずつ並列に投げると Workers のサブリクエストの数と Gmail の同時接続の数がメールの数だけ増え、利用上限に触れやすかった。
// ここは組み立てと読み取りだけの純粋な処理（通信は api/emails/route.ts）。応答は長さが決まっていないので、
// 後戻りする正規表現を使わず indexOf で前から1回なめ、パートの数にも上限を置く（絶対ルール3）
import { gmailErrorReason, isRateLimitReason } from "./sendVerify";

export const GMAIL_BATCH_URL = "https://gmail.googleapis.com/batch/gmail/v1";
// 1回のバッチに入れる数。Gmail は 50 を超えると利用上限に触れやすいと案内している。
// 中の要求は Gmail 側で並行に処理されるので、これまでの「詳細は同時20件」と同じ数にそろえる
export const BATCH_CHUNK = 20;

export type BatchItemResult =
  | { kind: "ok"; body: unknown }
  // 消えた・ID が正しくない（一覧から外す）
  | { kind: "missing" }
  // 利用上限・一時的な障害・応答が読めない（あとで取り直す）
  | { kind: "retry" }
  // そのほかの失敗（取り直しても変わらない。読み込めなかったものとして知らせる）
  // reason は Gmail のエラー理由コード（ログ用。あれば）
  | { kind: "failed"; status: number; reason?: string }
  | { kind: "unauthorized" };

export function buildBatchBody(paths: string[], boundary: string): string {
  return paths.map((p, i) => `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <item${i}>\r\n\r\nGET ${p}\r\n\r\n`).join("") + `--${boundary}--\r\n`;
}

// Content-Type の boundary を取り出す（引用符あり・なしの両方）
export function boundaryOf(contentType: string | null): string | null {
  if (!contentType) return null;
  const lower = contentType.toLowerCase();
  const at = lower.indexOf("boundary=");
  if (at < 0) return null;
  let v = contentType.slice(at + "boundary=".length);
  const semi = v.indexOf(";");
  if (semi >= 0) v = v.slice(0, semi);
  v = v.trim();
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1);
  return v && v.length <= 200 ? v : null;
}

// ステータスと中身から、そのメールをどう扱うかを決める
export function classifyBatchItem(status: number, body: unknown): BatchItemResult {
  if (status >= 200 && status < 300) return body && typeof body === "object" ? { kind: "ok", body } : { kind: "retry" };
  if (status === 404 || status === 400) return { kind: "missing" };
  if (status === 401) return { kind: "unauthorized" };
  if (status === 429 || status >= 500) return { kind: "retry" };
  if (status === 403 && isRateLimitReason(gmailErrorReason(body))) return { kind: "retry" };
  return { kind: "failed", status, reason: gmailErrorReason(body) };
}

// バッチの応答を、要求した順（Content-ID の番号）に並べて返す。見つからない・読めないものは retry にする
export function parseBatchResponse(text: string, boundary: string, count: number): BatchItemResult[] {
  const out: BatchItemResult[] = Array.from({ length: count }, () => ({ kind: "retry" }) as BatchItemResult);
  // JSON の文字列の中に生の改行は入らないので、改行をそろえても中身は変わらない
  const normalized = text.split("\r\n").join("\n");
  const segments = normalized.split(`--${boundary}`);
  // 最初は前置き、最後は終わりの印。数の上限を置く（壊れた応答で固まらないため）
  for (let s = 1, order = 0; s < segments.length && s <= count + 1; s++) {
    const seg = segments[s];
    if (seg.startsWith("--")) break;
    const outerEnd = seg.indexOf("\n\n");
    if (outerEnd < 0) continue;
    const outerHeaders = seg.slice(0, outerEnd).toLowerCase();
    let index = order++;
    const idAt = outerHeaders.indexOf("response-item");
    if (idAt >= 0) {
      let n = "";
      for (let i = idAt + "response-item".length; i < outerHeaders.length && n.length < 6; i++) {
        const c = outerHeaders[i];
        if (c < "0" || c > "9") break;
        n += c;
      }
      if (n) index = Number(n);
    }
    if (index < 0 || index >= count) continue;
    const inner = seg.slice(outerEnd + 2);
    // 中身の最初の行が「HTTP/1.1 200 OK」
    const lineEnd = inner.indexOf("\n");
    const statusLine = lineEnd >= 0 ? inner.slice(0, lineEnd) : inner;
    const status = Number(statusLine.split(" ")[1]);
    if (!Number.isFinite(status)) continue;
    const headEnd = inner.indexOf("\n\n");
    const rawBody = headEnd >= 0 ? inner.slice(headEnd + 2).trim() : "";
    let body: unknown = null;
    if (rawBody) {
      try { body = JSON.parse(rawBody); } catch { body = null; }
    }
    out[index] = classifyBatchItem(status, body);
  }
  return out;
}

