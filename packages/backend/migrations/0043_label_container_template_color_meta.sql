-- 0043 系统收纳盒标签模板开启颜色行。
--
-- 目的：收纳盒标签通过现有 meta 槽位在名称下方显示颜色中文名；系统物品模板的 meta 保持关闭
-- （家庭名语义不变）。件数不再进入标签内容。
--
-- 范围与边界：
-- - 只更新系统收纳盒模板（family_id IS NULL、kind='container'）的 spec.fields.meta.enabled=true；
--   不改字段定义、字号、位置、尺寸、介质、QR 或其它槽位，也不修改 0042；
-- - 家庭模板不受影响，历史 label_prints 快照不重写；
-- - 颜色为空或未知时由字段装配隐藏该行，不打印 hex。
--
-- 幂等与回滚：
-- - 重复执行得到同一 spec；应用回滚后模板保持 enabled=true，旧应用仍读取同一 JSON 结构。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.9、§7.19；
-- docs/design/pages/label-template-editor.md。

UPDATE label_templates
   SET spec = jsonb_set(spec, '{fields,meta,enabled}', 'true'::jsonb),
       updated_at = now()
 WHERE family_id IS NULL
   AND kind = 'container'
   AND spec ? 'fields';

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：系统 container 模板 meta 开启，系统 item 模板 meta 关闭。
-- SELECT kind, spec->'fields'->'meta'->>'enabled' AS meta_enabled
--   FROM label_templates
--  WHERE family_id IS NULL
--  ORDER BY kind;
