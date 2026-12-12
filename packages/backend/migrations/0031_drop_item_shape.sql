-- 0031 删除物品/目录形状字段：清理 items.attributes 的 shape 键并删除 catalog_products.shape 列（破坏性）。
--
-- 背景：物品“形状”从未是 items 列，而是客户端写进自由 JSONB `attributes` 的扩展键（无枚举/索引/约束），
-- 只驱动过表单选项、详情展示、AI 预填与模型匹配；商品目录的 `catalog_products.shape` 是相邻域的历史
-- 元数据，删除后已无任何读写方。产品确认不做兼容（不双写、不保留派生字段），由本迁移一次性清掉存量。
--
-- 语义与边界：
-- - `items.attributes` 是自由 JSONB：只按 `- 'shape'` 移除一个键，其余扩展键（categoryLabel/tagLabels 等）
--   逐字节保留；无该键的行不更新；
-- - `catalog_products.shape` 无索引/外键/CHECK 依赖（0006 建列），DROP COLUMN 连带删除其数据；
-- - 不重建列、不回填假值、不建替代字段；旧应用镜像读取这两个字段属预期不兼容；
-- - 旧客户端/旧 PWA 仍可能向 `attributes` 写 shape 键：新应用不读取，本迁移只在升级时清理一次。
--
-- 幂等：UPDATE 带 `attributes ? 'shape'` 守卫（已清理库复跑为 0 行）；DROP COLUMN IF EXISTS。
-- 迁移运行器外层单事务 + advisory lock，本文件不自开事务。
-- 依赖：items/catalog_products 由 0001/0006 等更早迁移创建；不依赖业务代码、不触碰 models 域的形状库
-- （`clay_models.shape_category`/`catalog_entries.shape_category` 是 3D 模型回退链的一部分，保留不动）。

-- ---------------------------------------------------------------------------
-- 1. 物品自由属性清理：只删 shape 键，其它键零影响。
-- ---------------------------------------------------------------------------

UPDATE items
   SET attributes = attributes - 'shape'
 WHERE attributes ? 'shape';

-- ---------------------------------------------------------------------------
-- 2. 商品目录：删除无消费方的形状列（列内数据一并删除，不回填）。
-- ---------------------------------------------------------------------------

ALTER TABLE catalog_products DROP COLUMN IF EXISTS shape;
