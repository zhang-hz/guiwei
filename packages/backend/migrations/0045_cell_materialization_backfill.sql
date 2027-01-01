-- 0045 格位物化派生列修复：按柜体结构与 cell_key 重算活动格位的分区/行/格序号与类型。
--
-- 目的：结构 apply 更新保留格位时未同步 `section_index`、`row_index`、`slot_index` 与 `kind`，
-- 行插入/删除或行类型变化后，位置树与标签仍按旧序号显示（例如插入抽屉行后出现两个「抽屉 5」）。
-- 本迁移随部署一次性执行，覆盖执行时所有可唯一映射的活动格位，不依赖之后是否再次编辑柜子；
-- 修复后物化列与共享 `generateCells` 的语义一致。
--
-- 范围与边界：
-- - 只更新活动格位（deleted_at IS NULL）的 section_index、row_index、slot_index、kind 四列；
--   不修改 cell_key、x/y/w/h、capacity_points、structure_revision、updated_at，不移动物品/容器，
--   不改 cabinets.structure，不触碰软删格位，不插入/删除任何行；
-- - cell_key 解析格式与共享 `parseCellKey` 一致：
--   `cab-<8位短id>-s<sectionId>:r<rowId>:c<slot>`，section/row id 允许 `-` 与 `_`；
-- - 仅当 key 能唯一映射到所属柜体 structure 时才更新：短 id 必须与 cabinets.id 一致，分区/行 id
--   在对应层级各只出现一次，slot 落在该行 slots 范围内，且行 kind/slots 取值合法
--   （挂衣行按结构 schema 固定 slots=1）；
-- - 无法解析的历史 key、短 id 不符、分区/行 id 缺失或重复、slot 越界、结构 JSON 缺失/畸形或行
--   kind/slots 非法（含 hanging 行 slots<>1）的格位保持原值，不猜选、不任取一行；迁移不因这些
--   异常数据失败；
-- - 不新增/修改约束、索引或列，不含 DDL/DELETE/DROP/TRUNCATE。
--
-- 幂等与回滚：
-- - 仅当四列与目标值不同时更新；重复执行映射结果一致，已是目标值的行保持不变；
-- - 数据修复不随应用回滚回退：旧应用仍从 cells 读取派生列，回滚后这些列保持修复值，不会丢失数据；
-- - 本迁移不加入 `OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS`，`ops rollback` 的兼容门禁仍按
--   未声明前向兼容的迁移处理，不会因数据修复放行；本迁移只改数据，不改变 schema。
--
-- 权威文档：docs/architecture/backend/domain-model.md §10（INV-CELL-2）；
-- docs/architecture/backend/placement-and-capacity.md §4.3、§7.2；
-- docs/architecture/implementation/data-and-api.md §4.2。

WITH parsed AS (
  SELECT c.id AS cell_id,
         c.cabinet_id,
         regexp_match(
           c.cell_key,
           '^cab-([0-9a-f]{8})-s([A-Za-z0-9_-]{1,16}):r([A-Za-z0-9_-]{1,16}):c(0|[1-9][0-9]*)$'
         ) AS parts,
         CASE
           WHEN jsonb_typeof(b.structure -> 'sections') = 'array' THEN b.structure -> 'sections'
           ELSE '[]'::jsonb
         END AS sections
    FROM cells c
    JOIN cabinets b ON b.id = c.cabinet_id
   WHERE c.deleted_at IS NULL
),
section_match AS (
  SELECT p.cell_id,
         p.parts,
         count(*) FILTER (WHERE s.value ->> 'id' = p.parts[2]) AS section_matches,
         (array_agg((s.ord - 1)::integer ORDER BY s.ord)
            FILTER (WHERE s.value ->> 'id' = p.parts[2]))[1] AS section_index,
         (array_agg(s.value ORDER BY s.ord)
            FILTER (WHERE s.value ->> 'id' = p.parts[2]))[1] AS section_value
    FROM parsed p
    CROSS JOIN LATERAL jsonb_array_elements(p.sections) WITH ORDINALITY AS s(value, ord)
   WHERE p.parts IS NOT NULL
     AND p.parts[1] = left(replace(lower(p.cabinet_id::text), '-', ''), 8)
   GROUP BY p.cell_id, p.parts
),
row_match AS (
  SELECT sm.cell_id,
         sm.parts,
         sm.section_index,
         count(*) FILTER (WHERE r.value ->> 'id' = sm.parts[3]) AS row_matches,
         (array_agg((r.ord - 1)::integer ORDER BY r.ord)
            FILTER (WHERE r.value ->> 'id' = sm.parts[3]))[1] AS row_index,
         (array_agg(r.value ORDER BY r.ord)
            FILTER (WHERE r.value ->> 'id' = sm.parts[3]))[1] AS row_value
    FROM section_match sm
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(sm.section_value -> 'rows') = 'array' THEN sm.section_value -> 'rows'
        ELSE '[]'::jsonb
      END
    ) WITH ORDINALITY AS r(value, ord)
   WHERE sm.section_matches = 1
   GROUP BY sm.cell_id, sm.parts, sm.section_index
),
-- 行 kind/slots 非法、或 hanging 行 slots<>1（结构 schema 要求挂衣行 slots=1）时不映射，保持原值。
mapped AS (
  SELECT rm.cell_id,
         rm.section_index,
         rm.row_index,
         CASE
           WHEN rm.parts[4] ~ '^[0-3]$' THEN rm.parts[4]::integer
           ELSE NULL
         END AS slot_index,
         rm.row_value ->> 'kind' AS kind,
         CASE
           WHEN (rm.row_value ->> 'slots') ~ '^[1-4]$' THEN (rm.row_value ->> 'slots')::integer
           ELSE NULL
         END AS slot_count
    FROM row_match rm
   WHERE rm.row_matches = 1
     AND rm.row_value ->> 'kind' IN ('shelf', 'drawer', 'hanging')
     AND NOT ((rm.row_value ->> 'kind') = 'hanging' AND (rm.row_value ->> 'slots') <> '1')
)
UPDATE cells c
   SET section_index = m.section_index,
       row_index = m.row_index,
       slot_index = m.slot_index,
       kind = m.kind
  FROM mapped m
 WHERE c.id = m.cell_id
   AND c.deleted_at IS NULL
   AND m.slot_index IS NOT NULL
   AND m.slot_count IS NOT NULL
   AND m.slot_index < m.slot_count
   AND (c.section_index, c.row_index, c.slot_index, c.kind) IS DISTINCT FROM
       (m.section_index, m.row_index, m.slot_index, m.kind);

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读说明）
-- ---------------------------------------------------------------------------
-- 本迁移只覆盖可唯一映射的活动格位；软删格位、无法解析的历史 key、短 id 不符、分区/行 id
-- 缺失或重复、slot 越界、结构 JSON 畸形以及非法行 kind/slots（含 hanging 行 slots<>1）的格位保持
-- 原样。需要核对这些边界时，按 `cells.cell_key` 与 `cabinets.structure` 逐柜比对；后续结构 apply
-- 会在同一事务内按共享 `generateCells` 校验活动格位（INV-CELL-2），无法通过时以 422
-- `MIGRATION_FAILED` 回滚。
