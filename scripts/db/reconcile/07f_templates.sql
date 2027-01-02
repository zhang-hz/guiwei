-- 07f_templates.sql — I7/L8：系统模板 4 套（每 kind 的 40×30 与 60×40）存在且按内置名可达；每家庭每 kind 默认 ≤1；
-- 系统模板不得为默认；spec 必须是 JSON 对象。
--
-- 期望：无输出。任一 check 计数非 0 即违反 L8；执行面为 `ops test --profile db` 与 `ops doctor`。
-- 执行器在 `to_regclass('public.codes')` 为 NULL（备份 schema < 0028）时跳过本组文件。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'label_templates.system_item_standard_missing' AS "check", count(*) AS n
    FROM (VALUES (1)) AS probe(value)
   WHERE NOT EXISTS (
     SELECT 1 FROM label_templates t
      WHERE t.family_id IS NULL AND t.kind = 'item' AND t.name = 'item-standard-60x40'
   )
  UNION ALL
  SELECT 'label_templates.system_container_standard_missing', count(*)
    FROM (VALUES (1)) AS probe(value)
   WHERE NOT EXISTS (
     SELECT 1 FROM label_templates t
      WHERE t.family_id IS NULL AND t.kind = 'container' AND t.name = 'container-standard-60x40'
   )
  UNION ALL
  SELECT 'label_templates.system_item_standard_40x30_missing', count(*)
    FROM (VALUES (1)) AS probe(value)
   WHERE NOT EXISTS (
     SELECT 1 FROM label_templates t
      WHERE t.family_id IS NULL AND t.kind = 'item' AND t.name = 'item-standard-40x30'
   )
  UNION ALL
  SELECT 'label_templates.system_container_standard_40x30_missing', count(*)
    FROM (VALUES (1)) AS probe(value)
   WHERE NOT EXISTS (
     SELECT 1 FROM label_templates t
      WHERE t.family_id IS NULL AND t.kind = 'container' AND t.name = 'container-standard-40x30'
   )
  UNION ALL
  SELECT 'label_templates.default_conflict', count(*)
    FROM (
      SELECT family_id, kind
        FROM label_templates
       WHERE is_default AND family_id IS NOT NULL
       GROUP BY family_id, kind
      HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'label_templates.system_is_default', count(*)
    FROM label_templates t
   WHERE t.family_id IS NULL AND t.is_default
  UNION ALL
  SELECT 'label_templates.spec_not_object', count(*)
    FROM label_templates t
   WHERE coalesce(jsonb_typeof(t.spec), 'null') <> 'object'
  UNION ALL
  SELECT 'label_templates.kind_invalid', count(*)
    FROM label_templates t
   WHERE t.kind NOT IN ('item', 'container')
) v
WHERE n > 0
ORDER BY "check";
