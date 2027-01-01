// 配信停止のワンクリック POST（README §13.23）。画面から外へ直接つなげない（CORS）ので、サーバーが代わりに送る。ログインしている人だけが使える。
// URL は本文に入れて受け取り、保存・ログしない
import { NextResponse } from "next/server";
import { readSessionLogin } from "../../lib/sessionToken";
import { MAX_UNSUBSCRIBE_LENGTH, postOneClick } from "../../lib/unsubscribe";

export async function POST(request: Request) {
  const me = await readSessionLogin(request);
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  const url = body?.url;
  if (typeof url !== "string" || url.length > MAX_UNSUBSCRIBE_LENGTH) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const ok = await postOneClick(url, { selfHost: new URL(request.url).hostname });
  return ok ? NextResponse.json({ success: true }) : NextResponse.json({ error: "Failed" }, { status: 502 });
}
