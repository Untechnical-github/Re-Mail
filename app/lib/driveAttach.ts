// Google ドライブからの添付（README §14.4。2027-01-01 本人指示）。権限は drive.file（googleScopes.ts。Picker で選んだファイルだけに触れる）。
// - 選んだファイルのうち、添付の合計（本文中の画像を含む）25MB に収まる通常のファイルは、中身を取って普通の添付にする
// - 25MB を超えるもの・Google 形式のファイル（ドキュメント・スプレッドシートなど）は、本文にファイル名のリンクとして入れる（純正 Gmail と同じ）
// - 端末のファイル・本文中の画像で添付に収まらないもの（合計25MB超、本文中の画像は1枚10MB超も）は、差出人のドライブへ上げてリンクにする（純正 Gmail と同じ。2027-01-01 本人決定）
// - 送る前に、本文のドライブのリンクが宛先に共有されているかを確かめ、共有されていなければ共有するかを聞く（純正 Gmail と同じ。閲覧権限）
import { parseHtml, getAttr, escapeText, escapeAttr, type HtmlNode } from "./htmlTree";
import { COMPOSE_LIMITS, overTotalBytes, splitCompose } from "./composeHtml";

// Picker が返すファイル（使う項目だけ）
export type PickedDriveFile = { id: string; name: string; mimeType: string; sizeBytes?: number; url?: string };

// 1回に選べる数・送る前に共有を確かめるリンクの数・1つのファイルの宛先の数の上限（絶対ルール3）
export const DRIVE_PICK_MAX = 50;
export const DRIVE_SHARE_CHECK_MAX = 20;
export const DRIVE_SHARE_RECIPIENTS_MAX = 100;

// ドライブのファイルの ID の形（英数字・-・_）
export const isDriveFileId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{10,200}$/.test(v);

// Google 形式のファイル（中身をそのまま取れないので、リンクにする）。フォルダ・ショートカットも同じ
export const isGoogleNativeMime = (mime: string): boolean => mime.startsWith("application/vnd.google-apps.");

// 選んだファイルを、添付にするものとリンクにするものに分ける（選んだ順に、合計が上限に収まるあいだは添付）。
// currentBytes は今の添付ファイルと本文中の画像の合計。大きさが分からないものはリンクにする
export function planDriveFiles(files: readonly PickedDriveFile[], currentBytes: number): { attach: PickedDriveFile[]; link: PickedDriveFile[] } {
  const attach: PickedDriveFile[] = [];
  const link: PickedDriveFile[] = [];
  let total = currentBytes;
  for (const f of files.slice(0, DRIVE_PICK_MAX)) {
    const size = f.sizeBytes;
    if (isGoogleNativeMime(f.mimeType) || typeof size !== "number" || !Number.isFinite(size) || size < 0 || overTotalBytes(total, size)) { link.push(f); continue; }
    attach.push(f);
    total += size;
  }
  return { attach, link };
}

// 端末のファイルを、順に足して添付の合計（本文中の画像を含む）に収まるもの（fit）と、収まらないもの（over。ドライブへ上げてリンクにする）に分ける
export function splitByTotal<T extends { size: number }>(files: readonly T[], currentBytes: number): { fit: T[]; over: T[] } {
  const fit: T[] = [];
  const over: T[] = [];
  let total = currentBytes;
  for (const f of files) {
    if (overTotalBytes(total, f.size)) { over.push(f); continue; }
    fit.push(f);
    total += f.size;
  }
  return { fit, over };
}

// 本文中の画像を、ドライブへ上げてリンクにするか（1枚10MB超、または添付と本文中の画像の合計が25MBを超える）。used は今の添付と本文中の画像の合計
export const inlineImageToDrive = (size: number, used: number): boolean => size > COMPOSE_LIMITS.maxImageBytes || overTotalBytes(used, size);

// ドライブへ上げる（resumable upload）。1回に送る大きさ（256KiB の倍数。Worker を通すので小さめ）と、上げられる1つのファイルの大きさ（純正 Gmail と同じ10GB）
export const DRIVE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
export const DRIVE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024 * 1024;

// ドライブが返す上げる先の URL か（サーバーはこの URL にだけ送る）
export function isDriveUploadUrl(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 2000) return false;
  let u: URL;
  try { u = new URL(v); } catch { return false; }
  return u.protocol === "https:" && u.hostname === "www.googleapis.com" && u.pathname === "/upload/drive/v3/files" && !!u.searchParams.get("upload_id");
}

// start から送る1回分の範囲（end は含まない）
export const uploadChunk = (start: number, total: number): { start: number; end: number } => ({ start, end: Math.min(total, start + DRIVE_UPLOAD_CHUNK_BYTES) });

// Content-Range（中身の無いファイルは「bytes */0」）
export const uploadContentRange = (start: number, end: number, total: number): string => (end > start ? `bytes ${start}-${end - 1}/${total}` : `bytes */${total}`);

// 途中（308）の Range「bytes=0-N」から、次に送る位置（N+1）。無ければ 0
export function uploadedUpTo(range: string | null): number {
  const m = (range || "").match(/^bytes=0-(\d{1,15})$/);
  return m ? Number(m[1]) + 1 : 0;
}

// 上げるのに失敗したときの文（対象はファイル名）
export const uploadFailed = (target: string) => `${target}のアップロードに失敗しました`;

const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);

// リンクの URL。Picker の URL がドライブ・ドキュメントの https のものならそれを、ほかはファイルを開く URL を作る
export function driveFileUrl(f: Pick<PickedDriveFile, "id" | "url">): string {
  if (f.url) {
    try {
      const u = new URL(f.url);
      if (u.protocol === "https:" && DRIVE_HOSTS.has(u.hostname)) return u.toString();
    } catch { /* 形の正しくない URL は使わない */ }
  }
  return `https://drive.google.com/open?id=${encodeURIComponent(f.id)}`;
}

// 本文に入れるリンク（ファイル名の文字のリンク。1つ1行）
export function driveLinksHtml(files: readonly Pick<PickedDriveFile, "id" | "name" | "url">[]): string {
  return files.map(f => `<a href="${escapeAttr(driveFileUrl(f))}">${escapeText(f.name || f.id)}</a><br>`).join("");
}

// URL がドライブのファイルを指していれば、その ID
export function driveFileIdOf(href: string): string | null {
  let u: URL;
  try { u = new URL(href); } catch { return null; }
  if (u.protocol !== "https:" || !DRIVE_HOSTS.has(u.hostname)) return null;
  const m = u.pathname.match(/\/d\/([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : u.searchParams.get("id");
  return isDriveFileId(id) ? id : null;
}

// 本文（引用・署名を除く）にあるドライブのファイルの ID（重なりなし、上限まで）。引用の中のリンクは相手のファイルなので確かめない
export function driveFileIdsInCompose(html: string): string[] {
  const ids: string[] = [];
  const walk = (nodes: HtmlNode[]) => {
    for (const n of nodes) {
      if (ids.length >= DRIVE_SHARE_CHECK_MAX) return;
      if (n.type !== "el") continue;
      if (n.name === "a") {
        const id = driveFileIdOf(getAttr(n, "href") || "");
        if (id && !ids.includes(id)) ids.push(id);
      }
      walk(n.children);
    }
  };
  walk(splitCompose(parseHtml(html)).body);
  return ids;
}

// ドライブのファイルの権限（使う項目だけ）
export type DrivePermission = { type?: string; role?: string; emailAddress?: string; domain?: string };

// 宛先のうち、ファイルを開けない人（小文字のアドレス）。リンクを知っている全員・そのドメイン・本人・本人を含むグループのアドレスが付いていれば開ける。
// グループの中の人は分からないので、グループのアドレスそのものが宛先のときだけ開けるとみなす
export function recipientsWithoutAccess(permissions: readonly DrivePermission[], recipients: readonly string[]): string[] {
  if (permissions.some(p => p.type === "anyone")) return [];
  const emails = new Set(permissions.filter(p => (p.type === "user" || p.type === "group") && p.emailAddress).map(p => p.emailAddress!.toLowerCase()));
  const domains = new Set(permissions.filter(p => p.type === "domain" && p.domain).map(p => p.domain!.toLowerCase()));
  const out: string[] = [];
  for (const r of recipients) {
    const a = r.trim().toLowerCase();
    if (!a || out.includes(a)) continue;
    const domain = a.slice(a.lastIndexOf("@") + 1);
    if (emails.has(a) || domains.has(domain)) continue;
    out.push(a);
  }
  return out;
}

// Picker のアプリの番号（Google Cloud のプロジェクト番号）。OAuth のクライアント ID の先頭の数字（「番号-文字列.apps.googleusercontent.com」）
export function pickerAppId(clientId: string | undefined): string | null {
  const m = (clientId || "").match(/^(\d+)-/);
  return m ? m[1] : null;
}

// 共有に失敗したときの文（対象はファイル名）
export const shareFailed = (target: string) => `${target}の共有に失敗しました`;
