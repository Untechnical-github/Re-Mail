// リンクプレビューの取得（README §9.10）。画面は共通設定「リンクプレビュー」がオンのときだけ呼ぶ。ログインしている人だけが使える。
// URL は本文に入れて POST する（クエリに入れると、Workers のリクエストのログに URL が残るため）。URL も結果も保存・ログしない
import { NextResponse } from "next/server";
import { auth } from "../../../auth";
import { fetchLinkPreview } from "../../lib/linkPreviewFetch";
import { MAX_PREVIEW_URL_LENGTH } from "../../lib/linkPreview";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.email || session.error === "RefreshAccessTokenError") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  const url = body?.url;
  if (typeof url !== "string" || url.length > MAX_PREVIEW_URL_LENGTH) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const preview = await fetchLinkPreview(url, { selfHost: new URL(request.url).hostname });
  return NextResponse.json({ preview });
}
