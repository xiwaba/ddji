-- 为 tasks 增加置顶标记（pinned）
ALTER TABLE tasks ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
