-- 06_values.sql — I6：时间统一 UTC 且不倒挂；数量/金额精度合法。
--
-- 守护：所有时间列必须是 `timestamptz`（禁止无时区 `timestamp`）；`updated_at` 不早于
-- `created_at`（含 0037 模型库的模型/批次/目标行）；库存流水与借还数量按整数件位记账，
-- 不允许小数。0037+ 新表检查以 `to_regclass` 门控，旧备份恢复库缺表时按 0 跳过；
-- 旧目录条目表已由 0039 删除，不再纳入时间倒挂检查。
--
-- 期望：无输出。任一 check 计数非 0 即违反 I6；执行面为 `ops test --profile db`
-- 与 `ops doctor`。
--
-- 只读：仅 SELECT / 系统目录查询。

SELECT * FROM (
  SELECT 'time.timestamp_without_time_zone' AS "check", count(*) AS n
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND data_type = 'timestamp without time zone'
  UNION ALL
  SELECT 'time.updated_before_created', count(*)
    FROM (
      SELECT 1 FROM items WHERE updated_at < created_at
      UNION ALL
      SELECT 1 FROM jobs WHERE updated_at < created_at
      UNION ALL
      SELECT 1 FROM runs WHERE updated_at < created_at
      UNION ALL
      SELECT 1 FROM clay_models WHERE updated_at < created_at
    ) t
  UNION ALL
  -- 0037 模型库：模型/批次/目标行的 updated_at 不早于 created_at。
  SELECT 'time.model_library_updated_before_created',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM (SELECT 1 FROM models WHERE updated_at < created_at UNION ALL SELECT 1 FROM model_batches WHERE updated_at < created_at UNION ALL SELECT 1 FROM model_targets WHERE updated_at < created_at) t',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  SELECT 'quantity.fractional_stock_log', count(*)
    FROM stock_logs
   WHERE amount <> trunc(amount)
  UNION ALL
  SELECT 'quantity.fractional_borrow', count(*)
    FROM borrow_records
   WHERE quantity <> trunc(quantity)
) v
WHERE n > 0
ORDER BY "check";
