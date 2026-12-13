-- 03_derived.sql — I3：派生数据与事实一致，且可重建。
--
-- 守护：未删除物品在检索索引中有行且版本不落后；有批次的库存型物品 `remaining`
-- 等于批次数量之和；模型库当前指针的发布门禁、revision 资产清单与媒体文件/引用一致、
-- 物品绑定摘要与迁移桥一致。派生数据只允许由重建任务重算，不允许手写修数；
-- 0037+/0038+ 检查以表与列存在性门控，旧备份恢复库缺对象时按 0 跳过；
-- 旧目录/快照表已由 0039 删除，不再有目录快照成员计数检查（目录是当前态投影）。
--
-- 期望：无输出。任一 check 计数非 0 即违反 I3；执行面为 `ops test --profile db`
-- 与 `ops doctor`。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'search_index.missing' AS "check", count(*) AS n
    FROM items i
    LEFT JOIN item_search_index si ON si.item_id = i.id
   WHERE i.deleted_at IS NULL
     AND si.item_id IS NULL
  UNION ALL
  SELECT 'search_index.stale', count(*)
    FROM item_search_index si
    JOIN items i ON i.id = si.item_id
   WHERE i.deleted_at IS NULL
     AND si.deleted_at IS NULL
     AND si.item_version < i.version
  UNION ALL
  SELECT 'inventory.remaining_vs_lots', count(*)
    FROM item_inventory inv
   WHERE EXISTS (
     SELECT 1
       FROM item_lots l
      WHERE l.item_id = inv.item_id
   )
     AND inv.remaining <> (
       SELECT sum(l.quantity)
         FROM item_lots l
        WHERE l.item_id = inv.item_id
     )
  UNION ALL
  -- 0037 模型库：当前指针必须指向本模型 approved 且 RuntimeProfile 等于当前值的 revision。
  SELECT 'models.current_revision_not_publishable',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM models m JOIN model_revisions r ON r.model_id = m.id AND r.content_digest = m.current_revision_digest JOIN library_state s ON s.id = 1 WHERE m.current_revision_digest IS NOT NULL AND (r.review_status <> ''approved'' OR r.runtime_profile <> s.active_runtime_profile)',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 0037 模型库：revision 资产清单中的摘要必须能解析到 committed 媒体文件。
  SELECT 'model_revisions.asset_missing_file',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM model_revisions rev CROSS JOIN LATERAL jsonb_array_elements(rev.assets) asset WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.state = ''committed'' AND f.deleted_at IS NULL AND (''sha256:'' || encode(f.sha256, ''hex'')) = asset ->> ''digest'')',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 0037 模型库：revision 资产清单中的摘要必须有对应 `model_revision` 文件引用。
  SELECT 'model_revisions.asset_missing_ref',
         CASE WHEN to_regclass('public.models') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM model_revisions rev CROSS JOIN LATERAL jsonb_array_elements(rev.assets) asset WHERE NOT EXISTS (SELECT 1 FROM file_refs ref JOIN files f ON f.id = ref.file_id WHERE ref.owner_type = ''model_revision'' AND ref.owner_id = rev.model_id AND ref.owner_revision = rev.content_digest AND (''sha256:'' || encode(f.sha256, ''hex'')) = asset ->> ''digest'')',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 0038 物品绑定：旧序号绑定与迁移桥给出的摘要必须一致（旧写入路径改绑后不得留陈旧摘要）。
  SELECT 'items.binding_digest_bridge_mismatch',
         CASE WHEN to_regclass('public.model_revision_legacy_map') IS NULL
                OR NOT EXISTS (
                  SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public'
                     AND table_name = 'items'
                     AND column_name = 'model_revision_digest')
              THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM items i JOIN model_revision_legacy_map map ON map.model_id = i.model_id AND map.legacy_revision = i.model_revision WHERE i.model_revision IS NOT NULL AND i.model_revision_digest IS NOT NULL AND i.model_revision_digest IS DISTINCT FROM map.content_digest',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 0038 物品绑定：迁移桥可解析的旧序号绑定必须已补齐摘要（迁移完整性/P2-09 切换前置）。
  SELECT 'items.legacy_binding_without_digest',
         CASE WHEN to_regclass('public.model_revision_legacy_map') IS NULL
                OR NOT EXISTS (
                  SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public'
                     AND table_name = 'items'
                     AND column_name = 'model_revision_digest')
              THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM items i JOIN model_revision_legacy_map map ON map.model_id = i.model_id AND map.legacy_revision = i.model_revision WHERE i.model_revision_digest IS NULL',
                false, true, '')))[1]::text::bigint::int
         END
) v
WHERE n > 0
ORDER BY "check";
