-- 0050 恢复 40×30 标签模板支持：新增两套 40×30 系统标准模板。
--
-- 目的：在保留现有 60×40 系统模板（item-standard-60x40 / container-standard-60x40）与全部
-- 现有家庭模板的前提下，新增 40×30 系统标准模板（item-standard-40x30 / container-standard-40x30），
-- 使无家庭默认时的默认解析与新建默认使用 40×30；用户已设置的 60×40 家庭默认继续优先。
--
-- 范围与边界：
-- - 只插入两行 label_templates：family_id=NULL、is_default=false（DDL 约束禁止系统模板设默认）、
--   kind 分别为 item/container、固定 id 见下、名称见下；
-- - spec 尺寸为 40×30（320×240 dots），介质预设为 media-40x30-gap（40×30 毫米缝标），
--   打印指引为标称值 40/30mm；字段沿用系统可读口径（名称 8pt/最多 4 行、位置 6.5pt/最多 2 行，
--   收纳盒 meta 开启显示颜色名、物品 meta 关闭），与 0042/0043/0044 后的 60×40 系统模板一致；
-- - 不修改/删除任何既有 60×40 系统模板、家庭模板（含其尺寸、字段与默认标记）、label_prints、
--   codes、code_bindings、code_namespaces 或其它表；不新增/删除表、列、索引、约束；
-- - 不触碰 0028/0042/0043/0044/0047/0048 等历史迁移文件；
-- - 默认解析由应用按固定内置名选择 item-standard-40x30 / container-standard-40x30，不依赖
--   列表的 updated_at 排序；60×40 系统模板仍通过模板列表/显式 id 可选可用。
--
-- 幂等与回滚：
-- - 以主键/唯一索引冲突守卫（ON CONFLICT DO NOTHING）；重复执行不新增、不更新任何行，
--   不刷新 updated_at；
-- - 旧应用（v0.14.1 及更早）只接受 60×40 与 media-60x40-gap，无法解析 40×30 系统模板，
--   且旧默认解析可能把新行当作系统默认；本迁移不属于前向兼容迁移，未登记
--   `OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS`（`infra/prod/scripts/_rollback_compat.sh`）。
--   `ops rollback` 兼容门禁会拒绝回滚到不支持 40×30 的旧版本；需要退回时按数据库恢复流程
--   回到升级前备份，不手工删除模板行或改写默认标记；
-- - 保留既有打印历史与 60×40 快照，不清空 label_prints；回滚应用也不会删除这两行 40×30 模板。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.9、§7.19；
-- docs/design/pages/label-template-editor.md；docs/architecture/operations/upgrade-guide.md。

INSERT INTO label_templates (id, family_id, kind, name, spec, is_default, created_by)
VALUES
  (
    'a1b2c3d4-0003-4000-8000-000000002803',
    NULL,
    'item',
    'item-standard-40x30',
    '{
      "format": 1,
      "dpi": 203,
      "kind": "item",
      "layout": "standard",
      "size": { "widthDots": 320, "heightDots": 240 },
      "media": {
        "presetId": "media-40x30-gap",
        "paper": "gap",
        "material": "thermal",
        "print": { "widthMm": 40, "heightMm": 30, "widthCorrectionPermille": 0, "heightCorrectionPermille": 0 },
        "offsetDots": { "x": 0, "y": 0 },
        "calibratedAt": null,
        "note": ""
      },
      "fields": {
        "name": { "enabled": true, "sizePt": 8, "maxLines": 4, "align": "left" },
        "location": { "enabled": true, "sizePt": 6.5, "maxLines": 2, "align": "left" },
        "meta": { "enabled": false, "sizePt": 5.5 },
        "footer": { "enabled": false, "text": "", "sizePt": 5.5 },
        "separator": false
      }
    }'::jsonb,
    false,
    NULL
  ),
  (
    'a1b2c3d4-0004-4000-8000-000000002804',
    NULL,
    'container',
    'container-standard-40x30',
    '{
      "format": 1,
      "dpi": 203,
      "kind": "container",
      "layout": "standard",
      "size": { "widthDots": 320, "heightDots": 240 },
      "media": {
        "presetId": "media-40x30-gap",
        "paper": "gap",
        "material": "thermal",
        "print": { "widthMm": 40, "heightMm": 30, "widthCorrectionPermille": 0, "heightCorrectionPermille": 0 },
        "offsetDots": { "x": 0, "y": 0 },
        "calibratedAt": null,
        "note": ""
      },
      "fields": {
        "name": { "enabled": true, "sizePt": 8, "maxLines": 4, "align": "left" },
        "location": { "enabled": true, "sizePt": 6.5, "maxLines": 2, "align": "left" },
        "meta": { "enabled": true, "sizePt": 5.5 },
        "footer": { "enabled": false, "text": "", "sizePt": 5.5 },
        "separator": false
      }
    }'::jsonb,
    false,
    NULL
  )
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：label_templates 共 4 套系统模板（每个 kind 各 40×30 与 60×40 一套），
--       40×30 两套的 size 为 320×240、media.presetId 为 media-40x30-gap、
--       60×40 两套保持 480×320 与 media-60x40-gap 且未被本迁移改写；
--       label_prints 行数与前值一致（本迁移不删除记录）。
-- SELECT kind, name, spec->'size' AS size, spec->'media'->>'presetId' AS media_preset
--   FROM label_templates
--  WHERE family_id IS NULL
--  ORDER BY kind, name;
