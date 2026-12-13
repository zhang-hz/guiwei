-- 04_lifecycle.sql — I4：有界数据（到期/临时）在被清理，不无界堆积。
--
-- 守护：以下**有运行期清理契约**的表超过保留期后仍在表内：
-- - `auth_challenges` / `sessions` / `upload_sessions`：`ops.cleanup` 的 `lifecycle-expired` 目标
--   （`deleteExpiredLifecycleBatch`，宽限 1 天给每日清理任务留出执行窗口）；
-- - `catalog_lookup_cache` / `ai_cache`：同上目标，缓存类按到期时刻即时判定；
-- - `auth_pair_requests`：`auth-pair` 目标（终结/过期后 24h 保留）；
-- - `idempotency_keys`：`idempotency-retention` 目标；
-- - `invitations`（终态邀请）：`lifecycle-expired` 目标（宽限 30 天；按 `expires_at` 判定，
--   撤销/用尽的行在到期后自然进入保留期，pending 且未过期的行不会被清理）；
-- - `families`（注销冷静期到期）：`family-deletion` 目标（开关+备份门开启时执行；宽限 2 天）；
-- - `admin_import_uploads`（过期/完成未消费 owner）：`admin-import` 目标（宽限 2 天）；
-- - `export_jobs`（过期产物/长期 processing/30 天历史行）：`export-retention` 目标（宽限 2/32 天）；
-- - `cabinets` / `containers`（回收站到期）：`spaces-trash` 目标（宽限 32 天；被 RESTRICT 引用阻塞
--   的行由清理跳过，本检查只统计「无引用、本应已删」的行，避免永久误报）；
-- - `account_recovery_grants`（过期恢复授权）：`lifecycle-expired` 目标（宽限 30 天）；
-- - `notifications`（已读 90 天/未读 180 天）：`notifications-retention` 目标（已读按
--   `COALESCE(read_at, created_at)`、未读按 `created_at` 判定）；
-- - `audit_logs`（365 天）：`audit-retention` 目标；
-- - `item_moves` / `stock_logs` / 已归还 `borrow_records` / `ai_usage`（各 365 天）与
--   `files` 中已物理回收的元数据行（`meta.purged=true`，90 天且无引用）：`history-retention` 目标；
-- - `clay_render_tasks`（终态 30 天）/ `clay_render_clients`（offline 7 天）：`render-retention` 目标。
-- 不把没有清理路径的表纳入本文件；新增检查前必须先有对应清理实现（`ops.cleanup` target）。
--
-- 时间基准：默认 `now()`（`ops test --profile db` 与 `ops doctor` 活库）。恢复演练对一份
-- **备份快照**执行时，执行器传入 `guiwei.reconcile_reference_time`（备份创建时刻），
-- 把「快照之后自然到期」排除在漂移之外；否则任何隔日旧备份都会结构性失败。
--
-- 期望：无输出。任一 check 计数非 0 即违反 I4；执行面为 `ops test --profile db`
-- 与 `ops doctor`（活库差异只报 WARN）。
--
-- 只读：仅 SELECT。

WITH reference AS (
  SELECT COALESCE(
           NULLIF(current_setting('guiwei.reconcile_reference_time', true), '')::timestamptz,
           now()
         ) AS at
)
SELECT * FROM (
  SELECT 'auth_challenges.expired' AS "check", count(*) AS n
    FROM auth_challenges
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
  UNION ALL
  SELECT 'sessions.expired', count(*)
    FROM sessions
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
  UNION ALL
  SELECT 'upload_sessions.expired', count(*)
    FROM upload_sessions
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
  UNION ALL
  SELECT 'auth_pair_requests.expired', count(*)
    FROM auth_pair_requests
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
  UNION ALL
  SELECT 'catalog_lookup_cache.expired', count(*)
    FROM catalog_lookup_cache
   WHERE expires_at < (SELECT at FROM reference)
  UNION ALL
  SELECT 'ai_cache.expired', count(*)
    FROM ai_cache
   WHERE expires_at < (SELECT at FROM reference)
  UNION ALL
  SELECT 'idempotency_keys.expired', count(*)
    FROM idempotency_keys
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
  UNION ALL
  SELECT 'invitations.expired', count(*)
    FROM invitations
   WHERE expires_at < (SELECT at FROM reference) - interval '30 days'
  UNION ALL
  SELECT 'account_recovery_grants.expired', count(*)
    FROM account_recovery_grants
   WHERE expires_at < (SELECT at FROM reference) - interval '30 days'
  UNION ALL
  SELECT 'notifications.read_overdue', count(*)
    FROM notifications
   WHERE state IN ('read', 'dismissed', 'handled')
     AND COALESCE(read_at, created_at) < (SELECT at FROM reference) - interval '90 days'
  UNION ALL
  SELECT 'notifications.unread_overdue', count(*)
    FROM notifications
   WHERE state = 'unread'
     AND created_at < (SELECT at FROM reference) - interval '180 days'
  UNION ALL
  SELECT 'audit_logs.overdue', count(*)
    FROM audit_logs
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
  UNION ALL
  SELECT 'item_moves.overdue', count(*)
    FROM item_moves
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
  UNION ALL
  SELECT 'stock_logs.overdue', count(*)
    FROM stock_logs
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
  UNION ALL
  SELECT 'borrow_records.returned_overdue', count(*)
    FROM borrow_records
   WHERE returned_at IS NOT NULL
     AND returned_at < (SELECT at FROM reference) - interval '365 days'
  UNION ALL
  SELECT 'ai_usage.overdue', count(*)
    FROM ai_usage
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
  UNION ALL
  SELECT 'files.purged_overdue', count(*)
    FROM files f
   WHERE f.state = 'deleted'
     AND f.deleted_at IS NOT NULL
     AND f.deleted_at < (SELECT at FROM reference) - interval '90 days'
     AND COALESCE((f.meta ->> 'purged')::boolean, false)
     AND NOT EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)
  UNION ALL
  SELECT 'clay_render_tasks.terminal_overdue', count(*)
    FROM clay_render_tasks
   WHERE state IN ('validated', 'expired', 'server_fallback', 'failed', 'canceled')
     AND COALESCE(completed_at, updated_at) < (SELECT at FROM reference) - interval '30 days'
  UNION ALL
  SELECT 'clay_render_clients.offline_overdue', count(*)
    FROM clay_render_clients
   WHERE state = 'offline'
     AND updated_at < (SELECT at FROM reference) - interval '7 days'
  UNION ALL
  SELECT 'families.deletion_overdue', count(*)
    FROM families
   WHERE status = 'pending_deletion'
     AND deletion_scheduled_at IS NOT NULL
     AND deletion_scheduled_at < (SELECT at FROM reference) - interval '2 days'
  UNION ALL
  -- `admin_import_uploads` 由迁移 0026 引入：旧备份 schema 用运行期动态 SQL 门控（表不存在按 0），
  -- 与 01_references 的 import_upload 检查同口径。
  SELECT 'admin_import_uploads.owner_unreleased',
         CASE WHEN to_regclass('public.admin_import_uploads') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM admin_import_uploads u WHERE '
                || '(u.status IN (''open'', ''completed'') AND COALESCE(u.consumed_at, u.completed_at, u.expires_at) < '
                || 'COALESCE(NULLIF(current_setting(''guiwei.reconcile_reference_time'', true), '''')::timestamptz, now()) - interval ''2 days'') '
                || 'OR (u.status = ''consumed'' AND COALESCE(u.consumed_at, u.expires_at) < '
                || 'COALESCE(NULLIF(current_setting(''guiwei.reconcile_reference_time'', true), '''')::timestamptz, now()) - interval ''2 days'' '
                || 'AND EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = u.file_id AND r.owner_type = ''import_upload'' AND r.owner_id = u.id))',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  SELECT 'export_jobs.expiry_overdue', count(*)
    FROM export_jobs
   WHERE status = 'ready'
     AND expires_at IS NOT NULL
     AND expires_at < (SELECT at FROM reference) - interval '2 days'
  UNION ALL
  SELECT 'export_jobs.processing_stale', count(*)
    FROM export_jobs
   WHERE status = 'processing'
     AND created_at < (SELECT at FROM reference) - interval '2 days'
  UNION ALL
  SELECT 'export_jobs.history_overdue', count(*)
    FROM export_jobs e
   WHERE e.status IN ('expired', 'failed')
     AND COALESCE(e.expires_at, e.finished_at, e.created_at)
         < (SELECT at FROM reference) - interval '32 days'
     AND NOT EXISTS (
       SELECT 1 FROM file_refs r WHERE r.owner_type = 'export_job' AND r.owner_id = e.id
     )
  UNION ALL
  SELECT 'spaces.cabinet_trash_overdue', count(*)
    FROM cabinets c
   WHERE c.deleted_at IS NOT NULL
     AND c.deleted_at < (SELECT at FROM reference) - interval '32 days'
     AND NOT EXISTS (SELECT 1 FROM items i WHERE i.cabinet_id = c.id)
     AND NOT EXISTS (
       SELECT 1 FROM items i JOIN cells cell ON cell.id = i.cell_id WHERE cell.cabinet_id = c.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM items i JOIN containers ct ON ct.id = i.container_id WHERE ct.cabinet_id = c.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM containers child JOIN containers parent ON parent.id = child.parent_container_id
        WHERE parent.cabinet_id = c.id
     )
  UNION ALL
  SELECT 'spaces.container_trash_overdue', count(*)
    FROM containers ct
   WHERE ct.deleted_at IS NOT NULL
     AND ct.deleted_at < (SELECT at FROM reference) - interval '32 days'
     AND NOT EXISTS (SELECT 1 FROM items i WHERE i.container_id = ct.id)
     AND NOT EXISTS (SELECT 1 FROM containers child WHERE child.parent_container_id = ct.id)
) v
WHERE n > 0
ORDER BY "check";
