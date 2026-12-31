// アカウントの Gmail のアクセストークン（サーバーだけで使う）。/api/emails と /api/notify で共通に使う。
import type { Session } from "next-auth";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getValidAccessToken } from "./googleToken";
import { encryptSecret, decryptSecret, EncryptionKeyMissingError } from "./tokenCrypto";
import { findLinkedAccount } from "./linkedAccountsStore";
import { logError } from "./safeLog";

// accountEmail が未指定、またはメインアカウント自身の場合はNextAuthのセッションが持つ
// トークンをそのまま使う。追加連携アカウントの場合は linked_accounts からリフレッシュトークンを引き、
// フェーズ2の getValidAccessToken で有効なアクセストークンを得る（必要ならD1に書き戻す）
export async function resolveAccessToken(session: Session, accountEmail: string | null): Promise<string | null> {
  if (!accountEmail || accountEmail.toLowerCase() === (session.user?.email || "").toLowerCase()) {
    return session.accessToken || null;
  }

  const db = getCloudflareContext().env.DB;
  // D1 ではアドレスを置き換えて保存している。更新は見つかった行に対して行う。
  // 暗号化の鍵が無いときは例外のまま上に返す（呼び出し側が 500 にする。再連携の問題ではないため）
  const row = await findLinkedAccount(db, session.user?.email || "", accountEmail);
  if (!row?.refresh_token) return null;

  // refresh_token/access_token は D1 に暗号化して保存している（tokenCrypto.ts）。
  // 壊れて復号できない値は再連携が必要なものとして扱う（null）。鍵が無いのは運用の問題なので例外のまま返す
  let storedRefreshToken: string;
  let storedAccessToken: string | null;
  try {
    storedRefreshToken = await decryptSecret(row.refresh_token);
    storedAccessToken = row.access_token ? await decryptSecret(row.access_token) : null;
  } catch (error) {
    if (error instanceof EncryptionKeyMissingError) throw error;
    logError("token.decrypt", {}, error);
    return null;
  }

  try {
    const result = await getValidAccessToken(accountEmail, storedAccessToken, row.expires_at ?? null, storedRefreshToken);
    const tokenChanged = result.accessToken !== storedAccessToken || result.expiresAt !== row.expires_at || !!result.refreshToken;
    if (tokenChanged || row.needs_reauth) {
      // Googleがリフレッシュトークンをローテーションした場合（result.refreshTokenが返る場合）は
      // 必ずD1側も更新する。ここを怠ると古いrefresh_tokenが残り続け、次回のリフレッシュ時に
      // invalid_grantで失効する（auth.tsのメインアカウント側と同じ理由でrefreshToken ?? 旧値を使う）。
      // 成功した以上、以前 needs_reauth が立っていてもここで解除する
      const nextRefreshToken = result.refreshToken ?? storedRefreshToken;
      const [encryptedAccessToken, encryptedRefreshToken] = await Promise.all([
        encryptSecret(result.accessToken),
        encryptSecret(nextRefreshToken),
      ]);
      await db.prepare(
        "UPDATE linked_accounts SET access_token = ?, expires_at = ?, refresh_token = ?, needs_reauth = 0 WHERE user_email = ? AND account_email = ?"
      ).bind(encryptedAccessToken, result.expiresAt, encryptedRefreshToken, row.user_email, row.account_email).run();
    }
    return result.accessToken;
  } catch (error: unknown) {
    logError("token.refresh.linked", {}, error);
    // invalid_grant/invalid_client はリフレッシュトークン自体が失効した恒久的なエラー
    // （auth.tsのメインアカウント側と同じ判定基準）。ネットワーク瞬断等の一時的な失敗まで
    // 再連携要求にしてしまうと、ユーザーに不要な再連携を何度も求めることになるため、
    // 恒久的なエラーのときだけ needs_reauth を立てる
    const code = (error as { error?: string } | null)?.error;
    const isPermanent = code === "invalid_grant" || code === "invalid_client";
    if (isPermanent) {
      await db.prepare(
        "UPDATE linked_accounts SET needs_reauth = 1 WHERE user_email = ? AND account_email = ?"
      ).bind(row.user_email, row.account_email).run().catch((e: unknown) => logError("token.markReauth", {}, e));
    }
    return null;
  }
}

