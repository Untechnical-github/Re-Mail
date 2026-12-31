-- 0006_translate_usage.sql
-- 翻訳（README §13.21）の月の上限を数える表。表を足すだけなので、この表を知らない古いコードもそのまま動く。
-- owner_key はログインしている本人のアドレスの HMAC、month は UTC の年月（例 2026-12）、chars はその月に送った文字数。翻訳した中身は置かない
CREATE TABLE IF NOT EXISTS translate_usage (
  owner_key TEXT NOT NULL,
  month TEXT NOT NULL,
  chars INTEGER NOT NULL,
  PRIMARY KEY (owner_key, month)
);
