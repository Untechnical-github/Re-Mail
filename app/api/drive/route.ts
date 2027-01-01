// Google ドライブからの添付（README §14.4。2027-01-01 本人指示）。権限は drive.file（googleScopes.ts。Picker で選んだファイルだけ）。
// - GET  ?kind=picker[&accountEmail=]：Picker に渡す API キー・アプリの番号・アクセストークン（no-store。どこにも保存せず、ログにも出さない）。
//        drive.file に同意する前にログインしたアカウントは 403 SCOPE_MISSING（画面は再ログインを促す）
// - GET  ?kind=file&id=[&accountEmail=]：ファイルの中身（添付にするもの）。ドライブの応答をそのまま流すだけで、保存しない。
//        Google 形式（中身をそのまま取れない）は 400 NOT_FILE、25MB を超えるものは 413 TOO_LARGE
// - POST { action: "access", fileIds, recipients }：本文のドライブのリンクのうち、宛先に共有されていないもの（宛先ごと）。
//        権限を読めないファイル（Picker で選んでいない・共有できない）は数えない
// - POST { action: "share", shares: [{ fileId, emails }] }：宛先に閲覧権限で共有する（共有の知らせのメールは送らない。送るメール自体が知らせになる）
// - POST { action: "uploadStart", name, mimeType, size }：差出人のドライブへ上げる準備（resumable upload。drive.file で作るファイル）→ { uploadUrl }
// - PUT  ?url=&start=&total=[&accountEmail=]：上げる中身の1回分（8MB まで）を、その URL へ流す → 途中は { next }、終わったら { file: { id, name, url } }。
//        中身はその場でドライブへ渡すだけで、どこにも保存しない。上げるのは取り直さない（同じファイルが2つできないように）
// ファイル名・アドレスはログに出さない（safeLog には処理名・HTTP ステータス・理由コードだけ）
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { auth } from "../../../auth";
import { resolveAccessToken } from "../../lib/serverAccessToken";
import { fetchWithRetry } from "../../lib/gmailFetch";
import { logError, logWarn } from "../../lib/safeLog";
import { gmailErrorReason } from "../../lib/sendVerify";
import { classifyPeopleFailure } from "../../lib/contactGroups";
import { isValidRecipientAddress } from "../../lib/composeRecipients";
import { COMPOSE_LIMITS } from "../../lib/composeHtml";
import { DRIVE_FILE_SCOPE } from "../../lib/googleScopes";
import {
  DRIVE_SHARE_CHECK_MAX, DRIVE_SHARE_RECIPIENTS_MAX, DRIVE_UPLOAD_CHUNK_BYTES, DRIVE_UPLOAD_MAX_BYTES, isDriveFileId, isDriveUploadUrl, uploadContentRange, uploadedUpTo, isGoogleNativeMime, pickerAppId, recipientsWithoutAccess, type DrivePermission,
} from "../../lib/driveAttach";

const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink";
const NO_STORE = { "Cache-Control": "no-store" };

async function sessionToken(accountEmail: string | null): Promise<{ token: string } | { res: NextResponse }> {
  const session = await auth();
  if (!session || !session.user?.email || session.error === "RefreshAccessTokenError") {
    return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  try {
    const token = await resolveAccessToken(session, accountEmail);
    if (!token) return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
    return { token };
  } catch (e) {
    logError("token.resolve", {}, e);
    return { res: NextResponse.json({ error: "Internal Server Error" }, { status: 500 }) };
  }
}

// Drive API の失敗を画面向けの形にする（401 は再ログイン、権限不足は SCOPE_MISSING、ファイルが無い・開けないは NOT_FOUND）
async function failure(name: string, res: Response): Promise<NextResponse> {
  const body = await res.json().catch(() => null);
  const kind = classifyPeopleFailure(res.status, body);
  if (kind === "unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (kind === "scope") return NextResponse.json({ error: "SCOPE_MISSING" }, { status: 403 });
  logWarn(name, { status: res.status, reason: gmailErrorReason(body) });
  if (kind === "apiDisabled") return NextResponse.json({ error: "API_DISABLED" }, { status: 503 });
  if (kind === "notFound" || kind === "rejected") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ error: "FAILED" }, { status: 502 });
}

// トークンが drive.file に同意したものか（同意する前にログインしたアカウントは Picker を開いても何も読めないので、先に断る）
async function hasDriveScope(token: string): Promise<boolean | null> {
  const res = await fetch("https://oauth2.googleapis.com/tokeninfo", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ access_token: token }).toString(),
  });
  if (!res.ok) { logWarn("drive.tokeninfo", { status: res.status }); return null; }
  const data = (await res.json().catch(() => null)) as { scope?: unknown } | null;
  return typeof data?.scope === "string" && data.scope.split(" ").includes(DRIVE_FILE_SCOPE);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const kind = searchParams.get("kind");
  const got = await sessionToken(searchParams.get("accountEmail"));
  if ("res" in got) return got.res;
  try {
    if (kind === "picker") {
      const apiKey = getCloudflareContext().env.GOOGLE_PICKER_API_KEY;
      const appId = pickerAppId(process.env.GOOGLE_CLIENT_ID);
      if (!apiKey || !appId) { logWarn("drive.picker.config", {}); return NextResponse.json({ error: "FAILED" }, { status: 503, headers: NO_STORE }); }
      const scope = await hasDriveScope(got.token);
      if (scope === null) return NextResponse.json({ error: "FAILED" }, { status: 502, headers: NO_STORE });
      if (!scope) return NextResponse.json({ error: "SCOPE_MISSING" }, { status: 403, headers: NO_STORE });
      return NextResponse.json({ apiKey, appId, token: got.token }, { headers: NO_STORE });
    }
    if (kind === "file") {
      const id = searchParams.get("id");
      if (!isDriveFileId(id)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      const headers = { Authorization: `Bearer ${got.token}` };
      const meta = await fetchWithRetry(`${FILES}/${id}?fields=name,mimeType,size&supportsAllDrives=true`, { headers });
      if (!meta.ok) return failure("drive.file.meta", meta);
      const m = (await meta.json().catch(() => null)) as { name?: unknown; mimeType?: unknown; size?: unknown } | null;
      const mime = typeof m?.mimeType === "string" ? m.mimeType : "application/octet-stream";
      if (isGoogleNativeMime(mime)) return NextResponse.json({ error: "NOT_FILE" }, { status: 400 });
      const size = Number(m?.size);
      if (!Number.isFinite(size) || size > COMPOSE_LIMITS.maxTotalBytes) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
      const res = await fetchWithRetry(`${FILES}/${id}?alt=media&supportsAllDrives=true`, { headers });
      if (!res.ok || !res.body) return failure("drive.file.media", res);
      // 中身は流すだけ（Worker にもどこにも置かない）。名前は日本語を含むのでヘッダーには URL の形で入れる
      return new Response(res.body, {
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Drive-Name": encodeURIComponent(typeof m?.name === "string" ? m.name : id),
          "X-Drive-Mime": encodeURIComponent(mime),
          ...NO_STORE,
        },
      });
    }
  } catch (e) {
    logError("drive.get", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ error: "Invalid request" }, { status: 400 });
}

const idList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= DRIVE_SHARE_CHECK_MAX && v.every(isDriveFileId) ? [...new Set(v)] : null;
const emailList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.length <= DRIVE_SHARE_RECIPIENTS_MAX && v.every(a => typeof a === "string" && isValidRecipientAddress(a))
    ? [...new Set((v as string[]).map(a => a.trim().toLowerCase()))] : null;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const raw = await request.json();
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const got = await sessionToken(typeof body.accountEmail === "string" ? body.accountEmail : null);
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}` };
  try {
    if (body.action === "access") {
      const ids = idList(body.fileIds);
      const recipients = emailList(body.recipients);
      if (!ids || !recipients) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      const files: { id: string; name: string; missing: string[] }[] = [];
      for (const id of ids) {
        const res = await fetchWithRetry(`${FILES}/${id}?fields=name,capabilities(canShare),permissions(type,role,emailAddress,domain)&supportsAllDrives=true`, { headers });
        if (res.status === 401) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        // Picker で選んでいないファイル（drive.file では読めない）・読めないファイルは確かめない
        if (!res.ok) { if (res.status !== 404 && res.status !== 403) logWarn("drive.access", { status: res.status }); continue; }
        const f = (await res.json().catch(() => null)) as { name?: unknown; capabilities?: { canShare?: unknown }; permissions?: unknown } | null;
        // 共有できない（権限を読めない）ファイルは聞いても共有できないので数えない
        if (!f || f.capabilities?.canShare !== true || !Array.isArray(f.permissions)) continue;
        const missing = recipientsWithoutAccess(f.permissions as DrivePermission[], recipients);
        if (missing.length > 0) files.push({ id, name: typeof f.name === "string" ? f.name : id, missing });
      }
      return NextResponse.json({ files }, { headers: NO_STORE });
    }
    if (body.action === "uploadStart") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const mime = typeof body.mimeType === "string" && /^[\w.+-]{1,100}\/[\w.+-]{1,100}$/.test(body.mimeType) ? body.mimeType : "application/octet-stream";
      const size = body.size;
      if (!name || name.length > 500 || typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 || size > DRIVE_UPLOAD_MAX_BYTES) {
        return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      }
      const res = await fetch(UPLOAD, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(size) },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) return failure("drive.upload.start", res);
      const uploadUrl = res.headers.get("Location");
      if (!isDriveUploadUrl(uploadUrl)) { logWarn("drive.upload.start", { status: res.status }); return NextResponse.json({ error: "FAILED" }, { status: 502 }); }
      return NextResponse.json({ uploadUrl }, { headers: NO_STORE });
    }
    if (body.action === "share") {
      if (!Array.isArray(body.shares) || body.shares.length > DRIVE_SHARE_CHECK_MAX) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      const shares: { fileId: string; emails: string[] }[] = [];
      for (const s of body.shares as { fileId?: unknown; emails?: unknown }[]) {
        const emails = emailList(s?.emails);
        if (!isDriveFileId(s?.fileId) || !emails) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
        shares.push({ fileId: s.fileId, emails });
      }
      // 失敗したファイル（ID）。同じ人に同じ権限を付け直しても重ならないので、混んでいるときは取り直してよい
      const failed: string[] = [];
      for (const s of shares) {
        for (const email of s.emails) {
          const res = await fetchWithRetry(`${FILES}/${s.fileId}/permissions?sendNotificationEmail=false&supportsAllDrives=true`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ type: "user", role: "reader", emailAddress: email }),
          });
          if (res.status === 401) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
          if (!res.ok) {
            logWarn("drive.share", { status: res.status, reason: gmailErrorReason(await res.json().catch(() => null)) });
            failed.push(s.fileId);
            break;
          }
        }
      }
      return NextResponse.json({ failed });
    }
  } catch (e) {
    logError("drive.post", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 500 });
  }
  return NextResponse.json({ error: "Invalid request" }, { status: 400 });
}

export async function PUT(request: Request) {
  const { searchParams } = new URL(request.url);
  const url = searchParams.get("url");
  const start = Number(searchParams.get("start"));
  const total = Number(searchParams.get("total"));
  if (!isDriveUploadUrl(url) || !Number.isSafeInteger(start) || !Number.isSafeInteger(total) || start < 0 || total < 0 || total > DRIVE_UPLOAD_MAX_BYTES) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const got = await sessionToken(searchParams.get("accountEmail"));
  if ("res" in got) return got.res;
  try {
    const chunk = await request.arrayBuffer();
    const end = start + chunk.byteLength;
    // 最後の1回のほかは決まった大きさ（ドライブは 256KiB の倍数で受け取る）
    if (chunk.byteLength > DRIVE_UPLOAD_CHUNK_BYTES || end > total || (end < total && chunk.byteLength !== DRIVE_UPLOAD_CHUNK_BYTES)) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    const res = await fetch(url, {
      method: "PUT",
      headers: { Authorization: `Bearer ${got.token}`, "Content-Range": uploadContentRange(start, end, total) },
      body: chunk,
    });
    if (res.status === 308) return NextResponse.json({ next: uploadedUpTo(res.headers.get("Range")) }, { headers: NO_STORE });
    if (!res.ok) return failure("drive.upload", res);
    const f = (await res.json().catch(() => null)) as { id?: unknown; name?: unknown; webViewLink?: unknown } | null;
    if (!isDriveFileId(f?.id)) { logWarn("drive.upload", { status: res.status }); return NextResponse.json({ error: "FAILED" }, { status: 502 }); }
    return NextResponse.json({
      file: { id: f.id, name: typeof f.name === "string" ? f.name : f.id, ...(typeof f.webViewLink === "string" ? { url: f.webViewLink } : {}) },
    }, { headers: NO_STORE });
  } catch (e) {
    logError("drive.upload", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 500 });
  }
}
