-- 07c_entity_coverage.sql — I7/L7：切换窗口「应有码但没有」的实体必须被补码收口。
--
-- 守护：**不存在任何绑定历史**的物品/收纳盒（含回收站软删行）。这类实体只可能由部署/回滚
-- 切换窗口的旧镜像创建（旧镜像不发行标签码），是真正的窗口异常；迁移 0028 回填后与补码 SOP
-- 收口后必须为 0。check 名固定为 `labels.entity_without_open_binding`，供部署/恢复 SOP grep。
--
-- 明确排除的合法产品状态（不算违规、不自动补码、不阻断 drill）：
-- - 有绑定历史但当前无开放绑定：最近码 retired 的「已停用，需要换新码」，以及转移后的原实体
--   （标签已转出）。二者应由用户在界面主动换新码/补发，不属于窗口异常；
-- - 已有开放绑定的 active 实体。
-- 排除口径与补码 SQL（`scripts/db/repair/backfill_label_codes.sql`）候选口径完全一致，
-- 保证 `ops doctor`/drill 报出的数量与 `ops labels-backfill` 可处理数量同源。
--
-- 期望：无输出。执行面为 `ops test --profile db`（空库必须全 0）、`ops doctor`（活库 WARN）
-- 与部署后/恢复后对账；补码后必须回到 0。
-- 执行器在 `to_regclass('public.codes')` 为 NULL（备份 schema < 0028）时跳过本组文件。
--
-- 只读：仅 SELECT。

SELECT * FROM (
  SELECT 'labels.entity_without_open_binding' AS "check", count(*) AS n
    FROM (
      SELECT 'item'::text AS entity_type, i.id AS entity_id FROM items i
      UNION ALL
      SELECT 'container'::text, c.id FROM containers c
    ) e
   WHERE NOT EXISTS (
     SELECT 1 FROM code_bindings b
      WHERE b.entity_type = e.entity_type
        AND b.entity_id = e.entity_id
   )
  UNION ALL
  SELECT 'labels.open_binding_entity_name_snapshot_empty', count(*)
    FROM code_bindings b
   WHERE b.unbound_at IS NULL
     AND btrim(b.entity_name_snapshot) = ''
) v
WHERE n > 0
ORDER BY "check";
