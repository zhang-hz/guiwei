-- 07a_code_format.sql — I7/L1：码串 = gw_label_format(namespace,type,serial)，类型/序列范围合法。
--
-- 守护：codes 行的码串必须与迁移 SQL 的 gw_label_format 重算结果逐字符一致；type 只有 1/2；
-- serial ∈ 1..999999；同一 (namespace,type,serial) 与同一码串不得重复（DB 唯一约束兜底，
-- 本检查用于发现约束被绕过/手工改数的异常库）。
--
-- 期望：无输出。任一 check 计数非 0 即违反 L1；执行面为 `ops test --profile db`
-- （空库必须全 0）与 `ops doctor`（活库差异只报 WARN，不自动修数据）。
-- 执行器在 `to_regclass('public.codes')` 为 NULL（备份 schema < 0028）时跳过本组文件。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'codes.format_mismatch' AS "check", count(*) AS n
    FROM codes c
   WHERE c.code <> gw_label_format(c.namespace, c.type, c.serial)
  UNION ALL
  SELECT 'codes.type_out_of_range', count(*)
    FROM codes c
   WHERE c.type NOT IN (1, 2)
  UNION ALL
  SELECT 'codes.serial_out_of_range', count(*)
    FROM codes c
   WHERE c.serial < 1 OR c.serial > 999999
  UNION ALL
  SELECT 'codes.duplicate_ns_type_serial', count(*)
    FROM (
      SELECT namespace, type, serial
        FROM codes
       GROUP BY namespace, type, serial
      HAVING count(*) > 1
    ) d
  UNION ALL
  SELECT 'codes.duplicate_code', count(*)
    FROM (
      SELECT code FROM codes GROUP BY code HAVING count(*) > 1
    ) d
) v
WHERE n > 0
ORDER BY "check";
