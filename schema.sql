-- Cloudflare D1 初始化脚本
-- 执行：npx wrangler d1 execute team_sxy --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS records (
  table_name TEXT NOT NULL,
  record_key TEXT NOT NULL,
  data TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (table_name, record_key)
);

CREATE INDEX IF NOT EXISTS idx_records_seq ON records (seq);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO meta (key, value) VALUES ('seq', 0);
