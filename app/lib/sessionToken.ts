// ログインのセッションのクッキーを読むだけで、ログインしている人のアドレスを返す（2026-12-31 本人報告：自動翻訳で混んでいると「再ログインが必要です」が出た）。
// auth() は jwt コールバックを通り、アクセストークンの期限が切れていれば Google にトークンを取りに行く。そのうえ Route Handler では
// 新しいトークンをクッキーに書けないので、期限が切れたあとは要求のたびに取り直す。Google を使わない API（翻訳）はこちらで読み、
// 翻訳の数だけ Google への取り直しを増やさない。トークンを更新できないと分かっている（RefreshAccessTokenError）ときは null
import { getToken } from "next-auth/jwt";

export async function readSessionLogin(request: Request, secret: string | undefined = process.env.AUTH_SECRET): Promise<string | null> {
  if (!secret) return null;
  // https では "__Secure-" の付いたクッキー（Auth.js と同じ決め方）。決め方がずれても読めるよう、もう片方も見る
  const https = new URL(request.url).protocol === "https:";
  for (const secureCookie of [https, !https]) {
    const token = await getToken({ req: request, secret, secureCookie });
    if (!token) continue;
    const email = typeof token.email === "string" ? token.email : "";
    if (!email || token.error === "RefreshAccessTokenError") return null;
    return email;
  }
  return null;
}
