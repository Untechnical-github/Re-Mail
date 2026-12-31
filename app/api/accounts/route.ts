import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { errorMessage } from "../../lib/errorMessage";
import { auth } from "../../../auth";
import { logError } from "../../lib/safeLog";
import { listLinkedAccounts, hasOwnLinkedAccount, deleteLinkedAccount, deleteAllLinkedAccounts } from "../../lib/linkedAccountsStore";
import { removeAccountForOwner, watchesByKeys } from "../../lib/notifyStore";
import { stopWatches } from "../../lib/gmailWatch";


export async function GET() {
  const session = await auth();
  if (!session?.user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const db = getCloudflareContext().env.DB;
    // アドレス・表示名・画像 URL は元に戻して返す（D1 では置き換え・暗号化している）
    // ownLinked：自分自身の連携行が残っている（画面が引き取りを頼む。auth.ts の adoptOwn）
    return NextResponse.json({ accounts: await listLinkedAccounts(db, session.user.email), ownLinked: await hasOwnLinkedAccount(db, session.user.email) });
  } catch (error: unknown) {
    logError("accounts.list", {}, error);
    return NextResponse.json({ error: "Database Error", details: errorMessage(error) }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const session = await auth();
  if (!session?.user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { searchParams } = new URL(request.url);
    const db = getCloudflareContext().env.DB;
    // すべてのアカウントからログアウト：本人に付いている連携をすべて外す（ログインし直したときに前の連携が戻らないように）。
    // 外したアカウントの新着通知も、1つずつ外すときと同じく本人のどの端末からも外す
    if (searchParams.get("all") === "1") {
      const removed = await deleteAllLinkedAccounts(db, session.user.email);
      for (const a of removed) {
        await stopWatches(db, await watchesByKeys(db, await removeAccountForOwner(db, session.user.email, a))).catch((e: unknown) => logError("notify.unlink", {}, e));
      }
      return NextResponse.json({ success: true });
    }
    const accountEmail = searchParams.get("account_email");
    if (!accountEmail) return NextResponse.json({ error: "account_email is required" }, { status: 400 });

    // 連携解除は linked_accounts のみ削除する。関連する chat_configs はあえて残す
    // （再連携すればそのまま復元されるため、ここで一緒に消す必要はない）
    await deleteLinkedAccount(db, session.user.email, accountEmail);
    // 新着通知：本人のどの端末からも、このアカウントの通知を外し、通知する端末が無くなったら watch を止める（README §13.16）
    await stopWatches(db, await watchesByKeys(db, await removeAccountForOwner(db, session.user.email, accountEmail))).catch((e: unknown) => logError("notify.unlink", {}, e));

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    logError("accounts.unlink", {}, error);
    return NextResponse.json({ error: "Database Error", details: errorMessage(error) }, { status: 500 });
  }
}
