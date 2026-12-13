-- 07b_bindings.sql — I7/L3/L4：绑定只关闭不删除；每码/每实体至多一个开放绑定；
-- active 码恰有一个开放绑定，开放绑定只能指向 active 码。
--
-- 期望：无输出。任一 check 计数非 0 即违反 L3/L4；执行面为 `ops test --profile db`
-- 与 `ops doctor`（活库差异只报 WARN）。
-- 执行器在 `to_regclass('public.codes')` 为 NULL（备份 schema < 0028）时跳过本组文件。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'code_bindings.multiple_open_per_code' AS "check", count(*) AS n
    FROM (
      SELECT code_id FROM code_bindings WHERE unbound_at IS NULL GROUP BY code_id HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'code_bindings.multiple_open_per_entity', count(*)
    FROM (
      SELECT entity_type, entity_id
        FROM code_bindings
       WHERE unbound_at IS NULL
       GROUP BY entity_type, entity_id
      HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'code_bindings.close_pair_mismatch', count(*)
    FROM code_bindings b
   WHERE (b.unbound_at IS NULL) <> (b.close_reason IS NULL)
  UNION ALL
  SELECT 'code_bindings.entity_type_invalid', count(*)
    FROM code_bindings b
   WHERE b.entity_type NOT IN ('item', 'container')
  UNION ALL
  SELECT 'codes.active_without_open_binding', count(*)
    FROM codes c
   WHERE c.state = 'active'
     AND NOT EXISTS (SELECT 1 FROM code_bindings b WHERE b.code_id = c.id AND b.unbound_at IS NULL)
  UNION ALL
  SELECT 'codes.active_open_binding_count_gt_one', count(*)
    FROM (
      SELECT c.id
        FROM codes c
        JOIN code_bindings b ON b.code_id = c.id AND b.unbound_at IS NULL
       WHERE c.state = 'active'
       GROUP BY c.id
      HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'code_bindings.open_binding_code_not_active', count(*)
    FROM code_bindings b
    JOIN codes c ON c.id = b.code_id
   WHERE b.unbound_at IS NULL
     AND c.state <> 'active'
  UNION ALL
  SELECT 'code_bindings.open_entity_missing', count(*)
    FROM code_bindings b
   WHERE b.unbound_at IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM items i WHERE b.entity_type = 'item' AND i.id = b.entity_id
       UNION ALL
       SELECT 1 FROM containers c WHERE b.entity_type = 'container' AND c.id = b.entity_id
     )
) v
WHERE n > 0
ORDER BY "check";
