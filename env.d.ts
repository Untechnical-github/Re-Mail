interface CloudflareEnv {
  DB: D1Database;
  // 新着通知（README §13.16）。どれかが無ければ通知だけが使えない（ほかの機能は変わらない）
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  GMAIL_PUBSUB_TOPIC?: string;
  PUBSUB_VERIFICATION_TOKEN?: string;
  // 翻訳（README §13.21）。鍵が無ければ翻訳だけが使えない。地域はグローバル以外のリソースのときだけ
  AZURE_TRANSLATOR_KEY?: string;
  AZURE_TRANSLATOR_REGION?: string;
  // ドライブから添付（README §14.4）の Picker 用のブラウザ向け API キー。無ければドライブからの添付だけが使えない
  GOOGLE_PICKER_API_KEY?: string;
}
