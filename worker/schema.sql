-- 云端看板快照表（Cloudflare D1）
-- 执行：npx wrangler d1 execute gupian-dashboards --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS dashboard_snapshots (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  dashboard_id   TEXT    NOT NULL,
  dashboard_name TEXT    NOT NULL DEFAULT '',
  created_at     TEXT    NOT NULL,
  payload        TEXT    NOT NULL,
  payload_size   INTEGER NOT NULL DEFAULT 0
);

-- 按看板查询历史时按 id 倒序
CREATE INDEX IF NOT EXISTS idx_snapshots_dashboard
  ON dashboard_snapshots (dashboard_id, id DESC);
