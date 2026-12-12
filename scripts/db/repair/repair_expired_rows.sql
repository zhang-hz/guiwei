-- repair_expired_rows.sql — `ops db-repair --target lifecycle` 执行面：清理超期有界数据。
--
-- 职责：按 reconcile `04_lifecycle.sql` 同口径，删除超过保留期仍留在表内的行：
-- 有界数据（宽限 1 天；缓存按到期时刻；邀请/恢复授权 30 天）：auth_challenges、sessions、
-- upload_sessions、auth_pair_requests、catalog_lookup_cache、ai_cache、idempotency_keys、
-- invitations、account_recovery_grants；保留期历史：notifications（已读 90 天/未读 180 天）、
-- audit_logs（365 天）、item_moves/stock_logs/已归还 borrow_records/ai_usage（各 365 天）、
-- files 中 purged 元数据行（90 天且无 file_refs）、clay_render_tasks（终态 30 天）、
-- clay_render_clients（offline 7 天）。用于清理既有漂移，使 `ops doctor` 的 I4 告警与后续
-- 备份/演练恢复为 0 差异。
--
-- 边界：只删除超保留期的行（不删未到期/锁定中/在途数据；未归还借还记录永久保留）；
-- 不处理其它不变量；
-- 不判断维护态（由 `ops db-repair` 强制）。正常每日常规清理由 `ops.cleanup` 的
-- `lifecycle-expired`/`auth-pair`/`idempotency-retention`/`notifications-retention`/
-- `audit-retention`/`history-retention`/`render-retention` 目标负责，本文件只为既有漂移补做。
--
-- 执行约定：GUC `guiwei.repair_apply`（true 才删）/ `guiwei.repair_source`（审计来源）/
-- `guiwei.repair_reference_time`（判定基准，缺省 now()）/ `guiwei.repair_batch_limit`
-- （单表单次删除上限，缺省 5000，1..5000）；返回 `check|pending|deleted` 多行；
-- apply 写一条 `audit_logs(action='ops.data_repair')`，摘要只含总数与来源。
-- 幂等：复跑 0 行；`ops db-repair --apply` 按 deleted=0 停止循环。
--
-- 权威：`docs/architecture/backend/database-invariants.md` I4；`production-runbook.md` §6.1。

WITH apply_flag AS (
  SELECT COALESCE(current_setting('guiwei.repair_apply', true), 'false')::boolean AS do_apply
),
reference AS (
  SELECT COALESCE(
           NULLIF(current_setting('guiwei.repair_reference_time', true), '')::timestamptz,
           now()
         ) AS at
),
limits AS (
  SELECT LEAST(5000, GREATEST(1, COALESCE(
           NULLIF(current_setting('guiwei.repair_batch_limit', true), '')::integer,
           5000))) AS max_rows
),
challenge_candidates AS (
  SELECT id FROM auth_challenges
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
),
challenge_deleted AS (
  DELETE FROM auth_challenges
   WHERE id IN (SELECT id FROM challenge_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
session_candidates AS (
  SELECT id FROM sessions
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
),
session_deleted AS (
  DELETE FROM sessions
   WHERE id IN (SELECT id FROM session_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
upload_candidates AS (
  SELECT id FROM upload_sessions
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
),
upload_deleted AS (
  DELETE FROM upload_sessions
   WHERE id IN (SELECT id FROM upload_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
pair_candidates AS (
  SELECT id FROM auth_pair_requests
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
),
pair_deleted AS (
  DELETE FROM auth_pair_requests
   WHERE id IN (SELECT id FROM pair_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
catalog_cache_candidates AS (
  SELECT ctid FROM catalog_lookup_cache
   WHERE expires_at < (SELECT at FROM reference)
),
catalog_cache_deleted AS (
  DELETE FROM catalog_lookup_cache
   WHERE ctid IN (SELECT ctid FROM catalog_cache_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
ai_cache_candidates AS (
  SELECT id FROM ai_cache
   WHERE expires_at < (SELECT at FROM reference)
),
ai_cache_deleted AS (
  DELETE FROM ai_cache
   WHERE id IN (SELECT id FROM ai_cache_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
idempotency_candidates AS (
  SELECT id FROM idempotency_keys
   WHERE expires_at < (SELECT at FROM reference) - interval '1 day'
),
idempotency_deleted AS (
  DELETE FROM idempotency_keys
   WHERE id IN (SELECT id FROM idempotency_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
invitation_candidates AS (
  -- 只删已过保留期的邀请（终态在 expires_at 之后 30 天）；pending 且未过期的行不满足条件。
  SELECT id FROM invitations
   WHERE expires_at < (SELECT at FROM reference) - interval '30 days'
),
invitation_deleted AS (
  DELETE FROM invitations
   WHERE id IN (SELECT id FROM invitation_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
recovery_grant_candidates AS (
  -- 过期账号恢复授权：过期后 30 天仍保留，便于人工排障与审计追溯；未过期行不满足条件。
  SELECT id FROM account_recovery_grants
   WHERE expires_at < (SELECT at FROM reference) - interval '30 days'
),
recovery_grant_deleted AS (
  DELETE FROM account_recovery_grants
   WHERE id IN (SELECT id FROM recovery_grant_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
notification_candidates AS (
  -- 已读/忽略/已处理按 COALESCE(read_at, created_at) 90 天；未读按 created_at 180 天。
  SELECT id FROM notifications
   WHERE (state IN ('read', 'dismissed', 'handled')
          AND COALESCE(read_at, created_at) < (SELECT at FROM reference) - interval '90 days')
      OR (state = 'unread' AND created_at < (SELECT at FROM reference) - interval '180 days')
),
notification_deleted AS (
  DELETE FROM notifications
   WHERE id IN (SELECT id FROM notification_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
audit_log_candidates AS (
  SELECT id FROM audit_logs
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
),
audit_log_deleted AS (
  DELETE FROM audit_logs
   WHERE id IN (SELECT id FROM audit_log_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
item_move_candidates AS (
  SELECT id FROM item_moves
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
),
item_move_deleted AS (
  DELETE FROM item_moves
   WHERE id IN (SELECT id FROM item_move_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
stock_log_candidates AS (
  SELECT id FROM stock_logs
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
),
stock_log_deleted AS (
  DELETE FROM stock_logs
   WHERE id IN (SELECT id FROM stock_log_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
borrow_record_candidates AS (
  -- 未归还记录是“当前借出”活状态：保留；只删已归还且超过 365 天的历史。
  SELECT id FROM borrow_records
   WHERE returned_at IS NOT NULL
     AND returned_at < (SELECT at FROM reference) - interval '365 days'
),
borrow_record_deleted AS (
  DELETE FROM borrow_records
   WHERE id IN (SELECT id FROM borrow_record_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
ai_usage_candidates AS (
  SELECT id FROM ai_usage
   WHERE created_at < (SELECT at FROM reference) - interval '365 days'
),
ai_usage_deleted AS (
  DELETE FROM ai_usage
   WHERE id IN (SELECT id FROM ai_usage_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
purged_file_candidates AS (
  -- 物理对象已回收的元数据行；无 file_refs 引用才删（避免级联删除仍在使用的引用）。
  SELECT f.id FROM files f
   WHERE f.state = 'deleted'
     AND f.deleted_at IS NOT NULL
     AND f.deleted_at < (SELECT at FROM reference) - interval '90 days'
     AND COALESCE((f.meta ->> 'purged')::boolean, false)
     AND NOT EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)
),
purged_file_deleted AS (
  DELETE FROM files
   WHERE id IN (SELECT id FROM purged_file_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
render_task_candidates AS (
  SELECT id FROM clay_render_tasks
   WHERE state IN ('validated', 'expired', 'server_fallback', 'failed', 'canceled')
     AND COALESCE(completed_at, updated_at) < (SELECT at FROM reference) - interval '30 days'
),
render_task_deleted AS (
  DELETE FROM clay_render_tasks
   WHERE id IN (SELECT id FROM render_task_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
render_client_candidates AS (
  SELECT id FROM clay_render_clients
   WHERE state = 'offline'
     AND updated_at < (SELECT at FROM reference) - interval '7 days'
),
render_client_deleted AS (
  DELETE FROM clay_render_clients
   WHERE id IN (SELECT id FROM render_client_candidates LIMIT (SELECT max_rows FROM limits))
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
audit AS (
  INSERT INTO audit_logs (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary)
  SELECT gen_random_uuid(), NULL, NULL, 'ops.data_repair', 'bounded_tables', NULL, 'success',
         jsonb_build_object(
           'repair', 'expired_rows',
           'source', COALESCE(current_setting('guiwei.repair_source', true), 'manual_repair'),
           'deleted',
           (SELECT count(*) FROM challenge_deleted)
             + (SELECT count(*) FROM session_deleted)
             + (SELECT count(*) FROM upload_deleted)
             + (SELECT count(*) FROM pair_deleted)
             + (SELECT count(*) FROM catalog_cache_deleted)
             + (SELECT count(*) FROM ai_cache_deleted)
             + (SELECT count(*) FROM idempotency_deleted)
             + (SELECT count(*) FROM invitation_deleted)
             + (SELECT count(*) FROM recovery_grant_deleted)
             + (SELECT count(*) FROM notification_deleted)
             + (SELECT count(*) FROM audit_log_deleted)
             + (SELECT count(*) FROM item_move_deleted)
             + (SELECT count(*) FROM stock_log_deleted)
             + (SELECT count(*) FROM borrow_record_deleted)
             + (SELECT count(*) FROM ai_usage_deleted)
             + (SELECT count(*) FROM purged_file_deleted)
             + (SELECT count(*) FROM render_task_deleted)
             + (SELECT count(*) FROM render_client_deleted)
         )
   WHERE (SELECT do_apply FROM apply_flag)
  RETURNING id
)
SELECT 'auth_challenges.expired' AS "check",
       (SELECT count(*) FROM challenge_candidates) AS pending,
       (SELECT count(*) FROM challenge_deleted) AS deleted
UNION ALL
SELECT 'sessions.expired', (SELECT count(*) FROM session_candidates), (SELECT count(*) FROM session_deleted)
UNION ALL
SELECT 'upload_sessions.expired', (SELECT count(*) FROM upload_candidates), (SELECT count(*) FROM upload_deleted)
UNION ALL
SELECT 'auth_pair_requests.expired', (SELECT count(*) FROM pair_candidates), (SELECT count(*) FROM pair_deleted)
UNION ALL
SELECT 'catalog_lookup_cache.expired', (SELECT count(*) FROM catalog_cache_candidates),
       (SELECT count(*) FROM catalog_cache_deleted)
UNION ALL
SELECT 'ai_cache.expired', (SELECT count(*) FROM ai_cache_candidates), (SELECT count(*) FROM ai_cache_deleted)
UNION ALL
SELECT 'idempotency_keys.expired', (SELECT count(*) FROM idempotency_candidates),
       (SELECT count(*) FROM idempotency_deleted)
UNION ALL
SELECT 'invitations.expired', (SELECT count(*) FROM invitation_candidates),
       (SELECT count(*) FROM invitation_deleted)
UNION ALL
SELECT 'account_recovery_grants.expired', (SELECT count(*) FROM recovery_grant_candidates),
       (SELECT count(*) FROM recovery_grant_deleted)
UNION ALL
SELECT 'notifications.overdue', (SELECT count(*) FROM notification_candidates),
       (SELECT count(*) FROM notification_deleted)
UNION ALL
SELECT 'audit_logs.overdue', (SELECT count(*) FROM audit_log_candidates),
       (SELECT count(*) FROM audit_log_deleted)
UNION ALL
SELECT 'item_moves.overdue', (SELECT count(*) FROM item_move_candidates),
       (SELECT count(*) FROM item_move_deleted)
UNION ALL
SELECT 'stock_logs.overdue', (SELECT count(*) FROM stock_log_candidates),
       (SELECT count(*) FROM stock_log_deleted)
UNION ALL
SELECT 'borrow_records.returned_overdue', (SELECT count(*) FROM borrow_record_candidates),
       (SELECT count(*) FROM borrow_record_deleted)
UNION ALL
SELECT 'ai_usage.overdue', (SELECT count(*) FROM ai_usage_candidates),
       (SELECT count(*) FROM ai_usage_deleted)
UNION ALL
SELECT 'files.purged_overdue', (SELECT count(*) FROM purged_file_candidates),
       (SELECT count(*) FROM purged_file_deleted)
UNION ALL
SELECT 'clay_render_tasks.terminal_overdue', (SELECT count(*) FROM render_task_candidates),
       (SELECT count(*) FROM render_task_deleted)
UNION ALL
SELECT 'clay_render_clients.offline_overdue', (SELECT count(*) FROM render_client_candidates),
       (SELECT count(*) FROM render_client_deleted)
ORDER BY 1;
