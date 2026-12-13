-- 02_state.sql — I2：状态取值合法，状态与联动时间字段一致。
--
-- 守护：终态任务必须有结束时间；模型库当前指针/发布时间、revision 审核状态/时间、
-- run 终态与成功摘要成对，环境状态恰一行。状态取值本身由各表 CHECK 保证（DB 层），
-- 本文件只守跨列联动；0037+ 新表检查以 `to_regclass` 门控，旧备份恢复库缺表时按 0 跳过。
-- 旧目录条目/目录快照表已由 0039 删除，不再有对应跨列检查（发布状态/当前指针以模型库为准）。
--
-- 期望：无输出。任一 check 计数非 0 即违反 I2；执行面为 `ops test --profile db`
-- 与 `ops doctor`。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'jobs.terminal_without_finished_at' AS "check", count(*) AS n
    FROM jobs
   WHERE status IN ('done', 'dead', 'canceled')
     AND finished_at IS NULL
  UNION ALL
  -- 0037 模型库：当前指针与发布时间成对（空指针不得带发布时间）。
  SELECT 'models.published_at_pair_mismatch',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM models WHERE (current_revision_digest IS NULL) <> (published_at IS NULL)',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 0037 模型库：审核状态与审核时间成对；pending 不得带审核人。
  SELECT 'model_revisions.review_pair_mismatch',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM model_revisions WHERE (review_status = ''pending'') <> (reviewed_at IS NULL) OR (review_status = ''pending'' AND reviewed_by IS NOT NULL)',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 0037 模型库：终态 run 必须有结束时间；成功 run 必须有候选摘要。
  SELECT 'model_runs.terminal_without_finished_at',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM model_runs WHERE status IN (''succeeded'', ''failed'', ''cancelled'') AND finished_at IS NULL',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  SELECT 'model_runs.succeeded_without_digest',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM model_runs WHERE status = ''succeeded'' AND content_digest IS NULL',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 0037 模型库：环境状态必须恰好一行（缺行时写命令 fail-closed，状态不可用即异常）。
  SELECT 'library_state.row_count_not_one',
         CASE WHEN to_regclass('public.library_state') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT CASE WHEN count(*) = 1 THEN 0 ELSE 1 END AS n FROM library_state',
                false, true, '')))[1]::text::bigint::int
         END
) v
WHERE n > 0
ORDER BY "check";
