-- 07d_retired.sql — I7/L5：retired 终态一致（无开放绑定、退役时间/原因成对、active 不携带退役字段）。
--
-- 期望：无输出。任一 check 计数非 0 即违反 L5；执行面为 `ops test --profile db` 与 `ops doctor`。
-- 执行器在 `to_regclass('public.codes')` 为 NULL（备份 schema < 0028）时跳过本组文件。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'codes.retired_with_open_binding' AS "check", count(*) AS n
    FROM code_bindings b
    JOIN codes c ON c.id = b.code_id
   WHERE b.unbound_at IS NULL
     AND c.state = 'retired'
  UNION ALL
  SELECT 'codes.retired_metadata_missing', count(*)
    FROM codes c
   WHERE c.state = 'retired'
     AND (c.retired_at IS NULL OR c.retired_reason IS NULL)
  UNION ALL
  SELECT 'codes.active_with_retired_metadata', count(*)
    FROM codes c
   WHERE c.state = 'active'
     AND (c.retired_at IS NOT NULL OR c.retired_reason IS NOT NULL)
  UNION ALL
  SELECT 'codes.retired_reason_invalid', count(*)
    FROM codes c
   WHERE c.state = 'retired'
     AND c.retired_reason NOT IN ('label_lost', 'label_damaged', 'manual', 'replaced_by_transfer', 'entity_purged')
) v
WHERE n > 0
ORDER BY "check";
