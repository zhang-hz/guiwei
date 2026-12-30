-- 0044 系统标签模板名称行数放宽到四行。
--
-- 目的：v6 QR 与新的右列几何下，系统物品/收纳盒标签的名称可显示到四行；只调整名称最大
-- 行数，位置、meta、footer、字号、尺寸、介质、QR 与短码都不变。
--
-- 范围与边界：
-- - 只更新系统标签模板（family_id IS NULL、kind IN ('item','container')）的
--   spec.fields.name.maxLines=4，不改 0042/0043，也不改家庭模板；
-- - 历史 label_prints 快照不重写；
-- - 名称列宽度与换行仍由服务端布局和字段截断按模板 spec 重新计算。
--
-- 幂等与回滚：
-- - 重复执行得到同一 spec；回滚应用/站点后，模板行仍保持 maxLines=4（数据库不回退）。
-- - 旧 release 校验 name.maxLines 为 1–3，回滚后系统模板的 maxLines=4 无法通过校验、不能渲染；
--   `ops rollback` 兼容门禁也会因 0044 未声明前向兼容而拒绝回滚
--   （`infra/prod/scripts/_rollback_compat.sh`）。该风险已由用户确认接受。
-- - 即使把系统模板名称行数恢复为 1–3，也只是让旧应用能渲染；0044 仍未列入
--   `OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS`，兼容门禁不会因此放行。当前门禁下只能前滚修复，
--   或按数据库恢复流程处理。本迁移不自动回滚数据，也不重写历史 label_prints 快照。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.9、§7.19；
-- docs/design/pages/label-template-editor.md。

UPDATE label_templates
   SET spec = jsonb_set(spec, '{fields,name,maxLines}', '4'::jsonb),
       updated_at = now()
 WHERE family_id IS NULL
   AND kind IN ('item', 'container')
   AND spec ? 'fields';

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：两套系统模板均为 name.maxLines=4，其它字段不变。
-- SELECT kind, spec->'fields'->'name'->>'maxLines' AS name_max_lines
--   FROM label_templates
--  WHERE family_id IS NULL
--  ORDER BY kind;
