-- 0041 物品颜色归一：把历史中文/英文颜色名转换为规范大写 hex。
--
-- 目的：`items.color` 的持久化契约是 `#RRGGBB`；历史 AI 识别草稿、旧客户端与手工输入
-- 曾把中文色名（如「黑色」）原样写入，导致客户端 3D 预览把颜色名当作 hex 使用并失败。
-- 本迁移只做数据归一：已知颜色名/别名 → 规范色表 hex；已是 hex 的值统一为大写。
--
-- 范围与边界：
-- - 只更新 `items.color`，不修改 `version`、`updated_at` 或任何其它列/表；
-- - 映射范围与共享色表 `@guiwei/shared` 的 `ITEM_COLOR_TABLE` 一致：8 个设计色板色 +
--   14 个常用色的 label、单字中文别名与英文别名，以及 22 个色表 hex 的大小写归一；
-- - 未知颜色文本（自定义色名、CSS 函数等）保持原样，不删除、不清空任何行；
-- - 不新增/修改约束、索引或列，不含 DDL/DELETE/DROP/TRUNCATE。
--
-- 幂等与回滚：
-- - 第二次执行时值已是规范 hex，CASE 仍映射到同一 hex，结果一致；可重复执行；
-- - 数据迁移不随应用回滚回退：应用版本回滚后颜色列保持 hex，旧应用按普通字符串读取，
--   不会因此丢失数据；如需恢复色名需另行显式数据修复，本迁移不提供反向映射。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.3/§7.6、
-- docs/architecture/implementation/clay-model-generator-design.md §5.4。
-- 前端契约：`packages/shared/src/pure/item-color.ts`（同一色表与归一规则）。

UPDATE items
   SET color = CASE lower(btrim(color))
     -- curated 8 色（设计色板；取色器只使用这些 hex）
     WHEN '鼠尾草' THEN '#7D8F72'
     WHEN 'sage' THEN '#7D8F72'
     WHEN '#7d8f72' THEN '#7D8F72'
     WHEN '陶土' THEN '#C9805C'
     WHEN 'terracotta' THEN '#C9805C'
     WHEN '#c9805c' THEN '#C9805C'
     WHEN '赭黄' THEN '#D2A24C'
     WHEN 'ochre' THEN '#D2A24C'
     WHEN '#d2a24c' THEN '#D2A24C'
     WHEN '雾蓝' THEN '#6F8199'
     WHEN 'mist blue' THEN '#6F8199'
     WHEN 'fog blue' THEN '#6F8199'
     WHEN '#6f8199' THEN '#6F8199'
     WHEN '紫藤' THEN '#9786A8'
     WHEN 'wisteria' THEN '#9786A8'
     WHEN '#9786a8' THEN '#9786A8'
     WHEN '豆沙' THEN '#C08479'
     WHEN 'bean paste' THEN '#C08479'
     WHEN '#c08479' THEN '#C08479'
     WHEN '暖白' THEN '#EFE8DA'
     WHEN 'warm white' THEN '#EFE8DA'
     WHEN 'ivory' THEN '#EFE8DA'
     WHEN '#efe8da' THEN '#EFE8DA'
     WHEN '炭灰' THEN '#5C6068'
     WHEN 'charcoal' THEN '#5C6068'
     WHEN '#5c6068' THEN '#5C6068'
     -- 常用 14 色（仅用于色名归一与展示）
     WHEN '黑色' THEN '#2B2B2B'
     WHEN '黑' THEN '#2B2B2B'
     WHEN 'black' THEN '#2B2B2B'
     WHEN '#2b2b2b' THEN '#2B2B2B'
     WHEN '白色' THEN '#F5F0E6'
     WHEN '白' THEN '#F5F0E6'
     WHEN 'white' THEN '#F5F0E6'
     WHEN '#f5f0e6' THEN '#F5F0E6'
     WHEN '灰色' THEN '#9A958C'
     WHEN '灰' THEN '#9A958C'
     WHEN 'gray' THEN '#9A958C'
     WHEN 'grey' THEN '#9A958C'
     WHEN '#9a958c' THEN '#9A958C'
     WHEN '银色' THEN '#B9BEC2'
     WHEN '银' THEN '#B9BEC2'
     WHEN 'silver' THEN '#B9BEC2'
     WHEN '#b9bec2' THEN '#B9BEC2'
     WHEN '米色' THEN '#D8C7A4'
     WHEN '米' THEN '#D8C7A4'
     WHEN 'beige' THEN '#D8C7A4'
     WHEN 'cream' THEN '#D8C7A4'
     WHEN '#d8c7a4' THEN '#D8C7A4'
     WHEN '橙色' THEN '#C7712F'
     WHEN '橙' THEN '#C7712F'
     WHEN 'orange' THEN '#C7712F'
     WHEN '#c7712f' THEN '#C7712F'
     WHEN '红色' THEN '#B24C43'
     WHEN '红' THEN '#B24C43'
     WHEN 'red' THEN '#B24C43'
     WHEN '#b24c43' THEN '#B24C43'
     WHEN '黄色' THEN '#C9A227'
     WHEN '黄' THEN '#C9A227'
     WHEN 'yellow' THEN '#C9A227'
     WHEN '#c9a227' THEN '#C9A227'
     WHEN '绿色' THEN '#5E7A5A'
     WHEN '绿' THEN '#5E7A5A'
     WHEN 'green' THEN '#5E7A5A'
     WHEN '#5e7a5a' THEN '#5E7A5A'
     WHEN '蓝色' THEN '#4F7090'
     WHEN '蓝' THEN '#4F7090'
     WHEN 'blue' THEN '#4F7090'
     WHEN '#4f7090' THEN '#4F7090'
     WHEN '紫色' THEN '#7E6A96'
     WHEN '紫' THEN '#7E6A96'
     WHEN 'purple' THEN '#7E6A96'
     WHEN '#7e6a96' THEN '#7E6A96'
     WHEN '棕色' THEN '#7A5233'
     WHEN '棕' THEN '#7A5233'
     WHEN '褐' THEN '#7A5233'
     WHEN 'brown' THEN '#7A5233'
     WHEN '#7a5233' THEN '#7A5233'
     WHEN '粉色' THEN '#C98F96'
     WHEN '粉' THEN '#C98F96'
     WHEN 'pink' THEN '#C98F96'
     WHEN '#c98f96' THEN '#C98F96'
     WHEN '金色' THEN '#B08A3E'
     WHEN '金' THEN '#B08A3E'
     WHEN 'gold' THEN '#B08A3E'
     WHEN '#b08a3e' THEN '#B08A3E'
     ELSE color
   END
 WHERE color IS NOT NULL
   AND lower(btrim(color)) IN (
     '鼠尾草', 'sage', '#7d8f72',
     '陶土', 'terracotta', '#c9805c',
     '赭黄', 'ochre', '#d2a24c',
     '雾蓝', 'mist blue', 'fog blue', '#6f8199',
     '紫藤', 'wisteria', '#9786a8',
     '豆沙', 'bean paste', '#c08479',
     '暖白', 'warm white', 'ivory', '#efe8da',
     '炭灰', 'charcoal', '#5c6068',
     '黑色', '黑', 'black', '#2b2b2b',
     '白色', '白', 'white', '#f5f0e6',
     '灰色', '灰', 'gray', 'grey', '#9a958c',
     '银色', '银', 'silver', '#b9bec2',
     '米色', '米', 'beige', 'cream', '#d8c7a4',
     '橙色', '橙', 'orange', '#c7712f',
     '红色', '红', 'red', '#b24c43',
     '黄色', '黄', 'yellow', '#c9a227',
     '绿色', '绿', 'green', '#5e7a5a',
     '蓝色', '蓝', 'blue', '#4f7090',
     '紫色', '紫', 'purple', '#7e6a96',
     '棕色', '棕', '褐', 'brown', '#7a5233',
     '粉色', '粉', 'pink', '#c98f96',
     '金色', '金', 'gold', '#b08a3e'
   );

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：不存在仍为已知色名的 items.color；未知自定义文本计数保持不变。
-- SELECT color, count(*) FROM items
--  WHERE lower(btrim(color)) IN ('黑色','灰色','米色','白色','银色','橙色','黑','灰','米','白','银','橙')
--  GROUP BY color;
