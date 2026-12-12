-- 07e_namespace.sql — I7/L2：每家庭一行命名空间；前缀全局唯一；codes.namespace = 家庭前缀；
-- 计数器 ≥ 该家庭该类型 MAX(serial)+1（只增、不回绕、不回收断号）。
--
-- 期望：无输出。任一 check 计数非 0 即违反 L2；执行面为 `ops test --profile db` 与 `ops doctor`。
-- 说明：本检查只作库内一致性 sanity check，不作为备份恢复的“计数器抬升”缓解（恢复口径见设计 §6.6）。
-- 执行器在 `to_regclass('public.codes')` 为 NULL（备份 schema < 0028）时跳过本组文件。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'code_namespaces.family_without_namespace' AS "check", count(*) AS n
    FROM families f
   WHERE NOT EXISTS (SELECT 1 FROM code_namespaces ns WHERE ns.family_id = f.id)
  UNION ALL
  SELECT 'code_namespaces.multiple_per_family', count(*)
    FROM (
      SELECT family_id FROM code_namespaces GROUP BY family_id HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'code_namespaces.prefix_invalid', count(*)
    FROM code_namespaces ns
   WHERE ns.prefix::text !~ '^[0-9]{4}$'
  UNION ALL
  SELECT 'code_namespaces.prefix_duplicate', count(*)
    FROM (
      SELECT prefix FROM code_namespaces GROUP BY prefix HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'codes.namespace_not_family_prefix', count(*)
    FROM codes c
    LEFT JOIN code_namespaces ns ON ns.family_id = c.family_id
   WHERE ns.prefix IS NULL OR c.namespace <> ns.prefix
  UNION ALL
  SELECT 'code_namespaces.item_counter_below_max', count(*)
    FROM code_namespaces ns
   WHERE ns.next_item_serial <= COALESCE(
     (SELECT max(c.serial) FROM codes c WHERE c.family_id = ns.family_id AND c.type = 1), 0
   )
  UNION ALL
  SELECT 'code_namespaces.container_counter_below_max', count(*)
    FROM code_namespaces ns
   WHERE ns.next_container_serial <= COALESCE(
     (SELECT max(c.serial) FROM codes c WHERE c.family_id = ns.family_id AND c.type = 2), 0
   )
) v
WHERE n > 0
ORDER BY "check";
