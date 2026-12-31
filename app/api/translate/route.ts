// メールの翻訳（README §13.21）。画面は共通設定「翻訳」がオンのときだけ呼ぶ。ログインしている人だけが使える。
// 文字は本文に入れて POST し、Azure Translator に渡して訳を返すだけ（保存・ログしない）。鍵が無ければ 503、月の上限を超えれば 429
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { readSessionLogin } from "../../lib/sessionToken";
import { countChars, monthKey, parseTranslateRequest } from "../../lib/translate";
import { refundTranslateChars, reserveTranslateChars } from "../../lib/translateUsage";
import { translateWithAzure } from "../../lib/translateAzure";
import { logError, logWarn } from "../../lib/safeLog";

export async function POST(request: Request) {
  // Google を使わないので、auth() ではなくクッキーを読むだけにする（翻訳の数だけトークンを取り直さない。lib/sessionToken.ts）
  const me = await readSessionLogin(request);
  if (!me) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const req = parseTranslateRequest(await request.json().catch(() => null));
  if (!req) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { env } = getCloudflareContext();
  const key = env.AZURE_TRANSLATOR_KEY;
  if (!key) return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 503 });
  const chars = countChars(req.texts);
  const month = monthKey(Date.now());
  try {
    if (!(await reserveTranslateChars(env.DB, me, chars, month))) return NextResponse.json({ error: "LIMIT" }, { status: 429 });
  } catch (e) {
    logError("translate.reserve", {}, e);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
  const started = Date.now();
  const result = await translateWithAzure(req.texts, req.to, { key, region: env.AZURE_TRANSLATOR_REGION || undefined })
    .catch((e: unknown) => { logError("translate.azure", {}, e); return { ok: false as const, status: 502 }; });
  if (!result.ok) {
    logWarn("translate.azure", { status: result.status, count: req.texts.length, durationMs: Date.now() - started });
    await refundTranslateChars(env.DB, me, chars, month).catch((e: unknown) => logError("translate.refund", {}, e));
    return NextResponse.json({ error: "Failed" }, { status: 502 });
  }
  // 送らなかった分は数えない
  if (result.unsentChars > 0) await refundTranslateChars(env.DB, me, result.unsentChars, month).catch((e: unknown) => logError("translate.refund", {}, e));
  return NextResponse.json({ texts: result.texts, from: result.from });
}
