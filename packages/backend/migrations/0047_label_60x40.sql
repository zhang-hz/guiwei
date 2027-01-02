-- 0047 标签模板升级为唯一 60×40 毫米画布与介质。
--
-- 目的：标签系统只保留 60×40 毫米（480×320 dots）一种尺寸与 media-60x40-gap 一种介质；
-- 把系统模板改名并升级到 60×40，同时把已存在的家庭模板一并迁移。本迁移不修改 label_prints，
-- 其后的 0048 一次性清空全部既有打印记录；旧尺寸、旧介质与旧版快照的读取兼容已移除。
--
-- 范围与边界：
-- - 只更新既有 label_templates 行的 name（仅两套系统模板）、spec.size、spec.media.presetId、
--   spec.media.paper、spec.media.print.widthMm/heightMm；不覆盖整块 spec；
-- - 保留 fields、media.material、media.offsetDots、media.calibratedAt、media.note、kind、layout、
--   family_id、is_default、created_by、created_at；所有行 updated_at 仅在确有变化时更新；
-- - 两套系统模板按固定 id 改名为 item-standard-60x40 / container-standard-60x40；
-- - 每行按现有 width/height 校准 permille 重新派生指引 mm：
--   widthMm = round(60 × (1 + widthPermille/1000), 1)，heightMm = round(40 × (1 + heightPermille/1000), 1)；
--   media.paper 统一为 gap（唯一介质预设的纸张形态）；
-- - 不修改/删除 label_prints、codes、code_bindings 或其它表；不新增/删除表、列、索引、约束；
-- - 不触碰 0028/0042/0043/0044 等历史迁移文件。
--
-- 幂等与回滚：
-- - 使用计算后的目标值比较 name/spec，仅在确实不同时更新；重复执行不产生新变化；
-- - 旧应用只接受 384 dots 以内的宽度与旧介质预设，无法解析升级后的 60×40 模板；本迁移与随后
--   清空打印历史的 0048 均不属于前向兼容迁移，`ops rollback` 兼容门禁会拒绝回滚到升级前版本
--   （`infra/prod/scripts/_rollback_compat.sh` 与 `OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS`
--   均未登记 0047/0048）。需要退回时只能按数据库恢复流程回到升级前备份；应用回滚不会还原模板
--   或打印历史，本迁移不自动回滚数据。
-- - 0047 本身不改 label_prints；打印历史由 0048 一次性清空，旧尺寸、旧介质与旧快照不再保留读取
--   兼容。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.9、§7.19；
-- docs/design/pages/label-template-editor.md。

WITH source AS (
  SELECT id,
         name,
         spec,
         COALESCE((spec #>> '{media,print,widthCorrectionPermille}')::numeric, 0) AS width_permille,
         COALESCE((spec #>> '{media,print,heightCorrectionPermille}')::numeric, 0) AS height_permille
    FROM label_templates
),
recalculated AS (
  SELECT id,
         name,
         spec,
         CASE id
           WHEN 'a1b2c3d4-0001-4000-8000-000000002801' THEN 'item-standard-60x40'
           WHEN 'a1b2c3d4-0002-4000-8000-000000002802' THEN 'container-standard-60x40'
           ELSE name
         END AS next_name,
         round(60 * (1 + width_permille / 1000), 1) AS width_mm,
         round(40 * (1 + height_permille / 1000), 1) AS height_mm
    FROM source
),
target AS (
  SELECT id,
         next_name,
         jsonb_set(
           jsonb_set(
             jsonb_set(
               jsonb_set(
                 jsonb_set(
                   jsonb_set(spec, '{size,widthDots}', '480'::jsonb, true),
                   '{size,heightDots}', '320'::jsonb, true
                 ),
                 '{media,presetId}', '"media-60x40-gap"'::jsonb, true
               ),
               '{media,paper}', '"gap"'::jsonb, true
             ),
             '{media,print,widthMm}', to_jsonb(width_mm), true
           ),
           '{media,print,heightMm}', to_jsonb(height_mm), true
         ) AS next_spec
    FROM recalculated
)
UPDATE label_templates AS t
   SET name = target.next_name,
       spec = target.next_spec,
       updated_at = now()
  FROM target
 WHERE t.id = target.id
   AND (t.name IS DISTINCT FROM target.next_name OR t.spec IS DISTINCT FROM target.next_spec);

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：两套系统模板名称为 60×40，全部模板的 size 为 480×320、media 预设为 media-60x40-gap。
-- SELECT id, kind, name, spec->'size' AS size, spec->'media'->>'presetId' AS media_preset
--   FROM label_templates
--  WHERE family_id IS NULL
--  ORDER BY kind;
