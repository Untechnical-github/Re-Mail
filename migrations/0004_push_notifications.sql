-- 0004_push_notifications.sql
-- 新着通知（README §13.16）。表を足すだけなので、この表を知らない古いコードもそのまま動く。
-- アドレス・プッシュの受け口・トークンは平文で置かない（キーは HMAC、中身は tokenCrypto.ts で暗号化）。メールの中身は置かない。

-- 端末のプッシュの登録（ブラウザごとに1つ）。sub_key は受け口の HMAC、owner_key はログインしている本人のアドレスの HMAC
CREATE TABLE IF NOT EXISTS push_subscriptions (
  sub_key TEXT PRIMARY KEY,
  owner_key TEXT NOT NULL,
  endpoint_enc TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_subscriptions_owner ON push_subscriptions(owner_key);

-- その端末で通知するアカウント。account_key はアカウントのアドレスの HMAC、account_enc はアドレスを暗号化したもの（端末が新着を取りにいくときに使う）
CREATE TABLE IF NOT EXISTS push_targets (
  sub_key TEXT NOT NULL,
  account_key TEXT NOT NULL,
  account_enc TEXT NOT NULL,
  PRIMARY KEY (sub_key, account_key)
);
CREATE INDEX IF NOT EXISTS push_targets_account ON push_targets(account_key);

-- Gmail の watch（通知を受けるアカウントだけ）。期限の前に更新するため、そのアカウントのリフレッシュトークンを暗号化して持つ
CREATE TABLE IF NOT EXISTS gmail_watches (
  account_key TEXT PRIMARY KEY,
  account_enc TEXT NOT NULL,
  refresh_enc TEXT NOT NULL,
  expiration INTEGER NOT NULL,
  last_push INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
