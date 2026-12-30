-- 0042 系统标签模板的可读性与默认字段收敛。
--
-- 目的：40×30 物理标签的系统模板采用更易辨认的名称/位置字号，并关闭收纳盒的件数 meta；
-- 物品与收纳盒两套模板都不再默认显示动态数量。meta 能力本身保留，家庭模板仍可显式开启。
--
-- 范围与边界：
-- - 只更新系统模板（family_id IS NULL）的 spec.fields：name.sizePt=8、location.sizePt=6.5、
--   meta.enabled=false；名称最多 3 行、位置最多 2 行与其它字段保持不变；
-- - 保留 media、尺寸、版式与 footer 等全部其它内容；不新增/删除字段，不改约束、索引与表结构；
-- - 家庭模板不受影响，历史 label_prints 快照不重写。
--
-- 幂等与回滚：
-- - 重复执行得到同一 spec；应用回滚时模板保持新默认值，仍可正常读取与渲染。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.9、§7.19；
-- docs/design/pages/label-template-editor.md。

UPDATE label_templates
   SET spec = jsonb_set(
         jsonb_set(
           jsonb_set(spec, '{fields,name,sizePt}', '8'::jsonb),
           '{fields,location,sizePt}', '6.5'::jsonb
         ),
         '{fields,meta,enabled}', 'false'::jsonb
       ),
       updated_at = now()
 WHERE family_id IS NULL
   AND spec ? 'fields';

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：两套系统模板均为 name 8pt / location 6.5pt / meta 关闭。
-- SELECT kind, spec->'fields'->'name'->>'sizePt' AS name_pt,
--        spec->'fields'->'location'->>'sizePt' AS location_pt,
--        spec->'fields'->'meta'->>'enabled' AS meta_enabled
--   FROM label_templates
--  WHERE family_id IS NULL
--  ORDER BY kind;
