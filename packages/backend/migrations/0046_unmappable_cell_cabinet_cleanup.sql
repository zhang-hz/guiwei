-- 0046 异常格位柜一次性清理：升级时软删含无法唯一映射活动格位的空柜。
--
-- 目的：0045 只回填可唯一映射的活动格位；非 `cab-`、短 id 不符、分区/行 id 缺失或重复、
-- slot 越界、畸形结构、非法行 kind/slots 与 hanging 行 slots<>1 的格位保持原样。按用户政策，
-- 升级过程一次性检查：柜体未软删且至少有一个活动格位无法按 0045 规则唯一安全映射时，若该柜
-- 当前没有活动物品或活动容器，则沿用既有 `softDeleteCabinet` 语义软删除；否则中止迁移并报告。
--
-- 范围与边界：
-- - 目标柜 = `cabinets.deleted_at IS NULL` 且存在 `cells.deleted_at IS NULL` 的无法映射格位；
--   正常柜（全部活动格位可映射，含正常空柜）与已软删柜不动；结构畸形但没有活动格位的柜不是目标；
-- - 空柜判定：没有任何活动物品或活动容器，覆盖柜体归属、格位引用、待归位但仍保留 cabinet 上下文、
--   容器链及其内部内容物；只要有一个目标柜非空，RAISE EXCEPTION 并列出目标柜数量与非空柜的
--   id/物品/容器计数，不软删任何柜子，迁移事务整体回滚；
-- - 软删只设置 `deleted_at = now()`、`version = version + 1`、`updated_at = now()`；不物理删除，
--   不移动物品/容器，不改 `cabinets.structure`，不改 `cells`（格位保留，沿用现有删除语义）；
--   不新增表/列/索引/约束，不保留运行期读取回退或双写；
-- - 一次性：由迁移版本机制只执行一次；重复执行时已软删柜不再是目标，无额外影响；
--   本迁移不加入 `OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS`。
--
-- 权威文档：docs/architecture/backend/placement-and-capacity.md §7.2；
-- docs/architecture/backend/domain-model.md §10（INV-CELL-2）。

DO $$
DECLARE
  target_ids uuid[];
  target_total integer;
  non_empty_count integer;
  non_empty_details text;
  updated_count integer;
BEGIN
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
       AND b.deleted_at IS NULL
  ),
  section_match AS (
    SELECT p.cell_id,
           p.cabinet_id,
           p.parts,
           count(*) FILTER (WHERE s.value ->> 'id' = p.parts[2]) AS section_matches,
           (array_agg(s.value ORDER BY s.ord)
              FILTER (WHERE s.value ->> 'id' = p.parts[2]))[1] AS section_value
      FROM parsed p
      CROSS JOIN LATERAL jsonb_array_elements(p.sections) WITH ORDINALITY AS s(value, ord)
     WHERE p.parts IS NOT NULL
       AND p.parts[1] = left(replace(lower(p.cabinet_id::text), '-', ''), 8)
     GROUP BY p.cell_id, p.cabinet_id, p.parts
  ),
  row_match AS (
    SELECT sm.cell_id,
           sm.parts,
           count(*) FILTER (WHERE r.value ->> 'id' = sm.parts[3]) AS row_matches,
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
     GROUP BY sm.cell_id, sm.parts
  ),
  mapped AS (
    SELECT rm.cell_id,
           CASE
             WHEN rm.parts[4] ~ '^[0-3]$' THEN rm.parts[4]::integer
             ELSE NULL
           END AS slot_index,
           CASE
             WHEN (rm.row_value ->> 'slots') ~ '^[1-4]$' THEN (rm.row_value ->> 'slots')::integer
             ELSE NULL
           END AS slot_count
      FROM row_match rm
     WHERE rm.row_matches = 1
       AND rm.row_value ->> 'kind' IN ('shelf', 'drawer', 'hanging')
       AND NOT ((rm.row_value ->> 'kind') = 'hanging' AND (rm.row_value ->> 'slots') <> '1')
  ),
  mappable_cells AS (
    SELECT cell_id
      FROM mapped
     WHERE slot_index IS NOT NULL
       AND slot_count IS NOT NULL
       AND slot_index < slot_count
  ),
  target_cabinets AS (
    SELECT DISTINCT p.cabinet_id
      FROM parsed p
     WHERE p.cell_id NOT IN (SELECT cell_id FROM mappable_cells)
  ),
  cabinet_containers AS (
    SELECT k.id AS container_id, k.cabinet_id
      FROM containers k
     WHERE k.cabinet_id IN (SELECT cabinet_id FROM target_cabinets)
    UNION
    SELECT k.id, c.cabinet_id
      FROM containers k
      JOIN cells c ON c.id = k.cell_id
     WHERE c.cabinet_id IN (SELECT cabinet_id FROM target_cabinets)
    UNION
    SELECT child.id, parent.cabinet_id
      FROM containers child
      JOIN containers parent ON parent.id = child.parent_container_id
     WHERE parent.cabinet_id IN (SELECT cabinet_id FROM target_cabinets)
    UNION
    SELECT child.id, c.cabinet_id
      FROM containers child
      JOIN containers parent ON parent.id = child.parent_container_id
      JOIN cells c ON c.id = parent.cell_id
     WHERE c.cabinet_id IN (SELECT cabinet_id FROM target_cabinets)
  ),
  target_counts AS (
    SELECT t.cabinet_id,
           (SELECT count(*)::integer
              FROM items i
             WHERE i.deleted_at IS NULL
               AND (
                 i.cabinet_id = t.cabinet_id
                 OR i.cell_id IN (SELECT c.id FROM cells c WHERE c.cabinet_id = t.cabinet_id)
                 OR i.container_id IN (
                   SELECT cc.container_id FROM cabinet_containers cc WHERE cc.cabinet_id = t.cabinet_id
                 )
               )) AS item_count,
           (SELECT count(*)::integer
              FROM cabinet_containers cc
              JOIN containers k ON k.id = cc.container_id
             WHERE cc.cabinet_id = t.cabinet_id
               AND k.deleted_at IS NULL) AS container_count
      FROM target_cabinets t
  )
  SELECT
    array_agg(cabinet_id) FILTER (WHERE item_count = 0 AND container_count = 0),
    count(*)::integer,
    count(*) FILTER (WHERE item_count > 0 OR container_count > 0)::integer,
    string_agg(
      format('%s(items=%s;containers=%s)', cabinet_id, item_count, container_count),
      '; ' ORDER BY cabinet_id
    ) FILTER (WHERE item_count > 0 OR container_count > 0)
  INTO target_ids, target_total, non_empty_count, non_empty_details
  FROM target_counts;

  IF target_total = 0 THEN
    RAISE NOTICE '0046 异常柜清理：未发现含无法唯一映射活动格位的活动柜';
    RETURN;
  END IF;

  IF non_empty_count > 0 THEN
    RAISE EXCEPTION '0046 异常柜清理中止：目标柜 % 个，其中 % 个仍有活动物品/容器，未软删任何柜子：%',
      target_total, non_empty_count, non_empty_details;
  END IF;

  UPDATE cabinets b
     SET deleted_at = now(),
         version = version + 1,
         updated_at = now()
   WHERE b.id = ANY(target_ids)
     AND b.deleted_at IS NULL;

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> target_total THEN
    RAISE EXCEPTION '0046 异常柜清理中止：目标柜 % 个，实际软删 % 个（迁移期间状态变化），事务回滚',
      target_total, updated_count;
  END IF;

  RAISE NOTICE '0046 异常柜清理完成：已软删 % 个空目标柜', updated_count;
END
$$;
