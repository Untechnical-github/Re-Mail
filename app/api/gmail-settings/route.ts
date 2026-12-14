// Gmail の設定（users.settings）の読み書き（README §9.9）。権限は gmail.settings.basic の範囲だけ（スコープは増やさない）。
// - GET  ?kind=vacation|language[&accountEmail=]：自動返信・表示言語を読む
// - POST { kind: "vacation", settings, originalText } / { kind: "language", displayLanguage } / { kind: "sendAs", sendAsEmail, displayName?, signature? }
// 値はどこにも保存せず、ログにも出さない（件名・本文・署名・名前は個人情報。safeLog には処理名と HTTP ステータスだけ）
// 書き込み（PUT / PATCH）は同じ値で上書きするだけなので、送り直しても結果は変わらない。ただし画面からは送り直さず、失敗を伝える
import { NextResponse } from "next/server";
import { auth } from "../../../auth";
import { resolveAccessToken } from "../../lib/serverAccessToken";
import { fetchWithRetry } from "../../lib/gmailFetch";
import { logError, logWarn } from "../../lib/safeLog";
import { gmailErrorReason } from "../../lib/sendVerify";
import { isScopeMissing } from "../../lib/gmailScopeError";
import { vacationFromGmail, vacationToGmail, parseVacationInput, parseSendAsPatch, isLanguageCode } from "../../lib/gmailSettings";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/settings";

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

// Gmail の失敗を画面向けの形にする（401 は再ログイン、権限不足は SCOPE_MISSING、ほかは理由コードだけ）
async function failure(name: string, res: Response): Promise<NextResponse> {
  if (res.status === 401) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (await isScopeMissing(res)) return NextResponse.json({ error: "SCOPE_MISSING" }, { status: 403 });
  const reason = gmailErrorReason(await res.json().catch(() => null));
  logWarn(name, { status: res.status, reason });
  // 送信元の書き換えを Gmail が断った（エイリアスの書き換えが許されていないなど）
  if (res.status === 403 || res.status === 400) return NextResponse.json({ error: "REJECTED", reason }, { status: 400 });
  return NextResponse.json({ error: "FAILED" }, { status: 502 });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const got = await sessionToken(searchParams.get("accountEmail"));
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}` };
  const kind = searchParams.get("kind");
  try {
    if (kind === "vacation") {
      const res = await fetchWithRetry(`${BASE}/vacation`, { headers });
      if (!res.ok) return failure("settings.vacation.get", res);
      return NextResponse.json({ vacation: vacationFromGmail(await res.json()) });
    }
    if (kind === "language") {
      const res = await fetchWithRetry(`${BASE}/language`, { headers });
      if (!res.ok) return failure("settings.language.get", res);
      const data = (await res.json()) as { displayLanguage?: unknown };
      return NextResponse.json({ displayLanguage: isLanguageCode(data.displayLanguage) ? data.displayLanguage : null });
    }
  } catch (e) {
    logError("settings.get", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 500 });
  }
  return NextResponse.json({ error: "Invalid request" }, { status: 400 });
}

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
  const headers = { Authorization: `Bearer ${got.token}`, "Content-Type": "application/json" };
  try {
    if (body.kind === "vacation") {
      const input = parseVacationInput(body);
      if (!input) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      const v = vacationToGmail(input.settings, input.originalText);
      if (!v.ok) return NextResponse.json({ error: "INVALID", reason: v.reason }, { status: 400 });
      const res = await fetch(`${BASE}/vacation`, { method: "PUT", headers, body: JSON.stringify(v.body) });
      if (!res.ok) return failure("settings.vacation.put", res);
      return NextResponse.json({ vacation: vacationFromGmail(await res.json()) });
    }
    if (body.kind === "language") {
      if (!isLanguageCode(body.displayLanguage)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      const res = await fetch(`${BASE}/language`, { method: "PUT", headers, body: JSON.stringify({ displayLanguage: body.displayLanguage }) });
      if (!res.ok) return failure("settings.language.put", res);
      const data = (await res.json()) as { displayLanguage?: unknown };
      // Gmail が対応しない言語は近いものに置き換えて返すので、実際に入った値を返す
      return NextResponse.json({ displayLanguage: isLanguageCode(data.displayLanguage) ? data.displayLanguage : null });
    }
    if (body.kind === "sendAs") {
      const p = parseSendAsPatch(body);
      if ("error" in p) return NextResponse.json({ error: p.error }, { status: 400 });
      const res = await fetch(`${BASE}/sendAs/${encodeURIComponent(p.sendAsEmail)}`, { method: "PATCH", headers, body: JSON.stringify(p.patch) });
      if (!res.ok) return failure("settings.sendAs.patch", res);
      const data = (await res.json()) as { displayName?: unknown; signature?: unknown };
      // Gmail は署名の HTML を安全化して保存するので、保存された値を返す（画面はこれで作成画面の署名を入れ替える）
      return NextResponse.json({
        displayName: typeof data.displayName === "string" ? data.displayName : "",
        signature: typeof data.signature === "string" ? data.signature : "",
      });
    }
  } catch (e) {
    logError("settings.post", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 500 });
  }
  return NextResponse.json({ error: "Invalid request" }, { status: 400 });
}
