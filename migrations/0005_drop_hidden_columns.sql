-- 0005_drop_hidden_columns.sql
-- 廃止した非表示（2026-12-10）の列を落とす（2026-12-19）。本番 D1 で is_hidden=1・hidden_at_date あり・unhide_on_new=1 が0行なことを確認済み。
-- 2段階の2つ目：列を読み書きしないコード（段階1）がデプロイされてからこのファイルを当てる。
-- 3列とも索引・制約に入っていないので DROP COLUMN できる（DROP TABLE ではない）。
ALTER TABLE chat_configs DROP COLUMN is_hidden;
ALTER TABLE chat_configs DROP COLUMN hidden_at_date;
ALTER TABLE chat_configs DROP COLUMN unhide_on_new;
