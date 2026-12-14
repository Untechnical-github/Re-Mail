import "next-auth";

declare module "next-auth" {
  interface Session {
    accessToken?: string;
    // サーバーだけで使う（新着通知の watch を期限の前に更新するため。publicSession.ts がブラウザに返す前に取り除く）
    refreshToken?: string;
    // リフレッシュトークンが失効したとき "RefreshAccessTokenError" が入る（auth.ts の session コールバック参照）
    error?: string;
  }
}
