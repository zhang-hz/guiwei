-- 07g_prints.sql — I7/L10/L11：打印记录与码/家庭一致；模板归属合法；动作/变体/尺寸取值合法。
--
-- 守护：`label_prints` 记录只追加（无 UPDATE/DELETE 代码路径由代码审计保证，不在 SQL 断言），
-- 记录与码的 family_id 一致、entity_type 合法、template_id 为 NULL/系统/同家庭。
--
-- 期望：无输出。任一 check 计数非 0 即违反 L10/L11；执行面为 `ops test --profile db` 与 `ops doctor`。
-- 执行器在 `to_regclass('public.codes')` 为 NULL（备份 schema < 0028）时跳过本组文件。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'label_prints.family_mismatch' AS "check", count(*) AS n
    FROM label_prints p
    JOIN codes c ON c.id = p.code_id
   WHERE p.family_id <> c.family_id
  UNION ALL
  SELECT 'label_prints.entity_type_invalid', count(*)
    FROM label_prints p
   WHERE p.entity_type NOT IN ('item', 'container')
  UNION ALL
  SELECT 'label_prints.action_invalid', count(*)
    FROM label_prints p
   WHERE p.action NOT IN ('exported', 'shared', 'stuck')
  UNION ALL
  SELECT 'label_prints.variant_invalid', count(*)
    FROM label_prints p
   WHERE p.variant NOT IN ('png_1x', 'png_2x', 'label_pdf', 'batch_pdf')
  UNION ALL
  SELECT 'label_prints.size_invalid', count(*)
    FROM label_prints p
   WHERE p.width_dots <= 0 OR p.height_dots <= 0
  UNION ALL
  SELECT 'label_prints.template_family_mismatch', count(*)
    FROM label_prints p
    JOIN label_templates t ON t.id = p.template_id
   WHERE t.family_id IS NOT NULL
     AND t.family_id <> p.family_id
  UNION ALL
  SELECT 'label_prints.code_family_missing', count(*)
    FROM label_prints p
   WHERE NOT EXISTS (
     SELECT 1 FROM codes c WHERE c.id = p.code_id AND c.family_id = p.family_id
   )
) v
WHERE n > 0
ORDER BY "check";
