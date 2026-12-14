interface CloudflareEnv {
  DB: D1Database;
  // 新着通知（README §13.16）。どれかが無ければ通知だけが使えない（ほかの機能は変わらない）
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  GMAIL_PUBSUB_TOPIC?: string;
  PUBSUB_VERIFICATION_TOKEN?: string;
}
