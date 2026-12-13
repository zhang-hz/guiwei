-- 0010 任务取消请求列与索引（兼容既有库）。
--
-- 背景：jobs.cancel_requested_at 已包含在 0008 的表定义中；本迁移为「0008 之前已建库」的实例补齐
-- 同名列与索引，使用 IF NOT EXISTS 保证空库首次迁移时为 no-op、既有库可安全补列。
-- 语义：取消请求只写时间戳；Worker 在检查点消费后把 status 置 canceled，不直接中断执行中的事务。
--
-- 权威文档：docs/architecture/implementation/backend.md §8.1（jobs 状态机）。

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS ix_jobs_cancel_requested ON jobs (status, cancel_requested_at);
