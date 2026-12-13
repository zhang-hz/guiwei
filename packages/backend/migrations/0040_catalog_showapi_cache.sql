-- 0040 商品目录第三方缓存：公共字段、源图信息与来源唯一约束。
--
-- 目的：把 ShowAPI 66-22 商品条码结果写入 `catalog_products(scope='third_party_cache')` 永久正缓存；
-- 同一来源 `source_ref='showapi:<barcode>'` 只保留一行，刷新时整条覆盖商品字段与源图信息。
--
-- 范围与边界：
-- - 扩张 `catalog_products`：`source_image_url`、`source_image_fetched_at`、`manufacturer`、`description`
--   四列全部可空，旧镜像与系统/家庭商品行无需回填即可继续读写；
-- - 新增部分唯一索引 `uq_catalog_products_third_party_source_ref`，只约束 `scope='third_party_cache'`
--   且 `source_ref` 非空的行；system/family 行的 `source_ref='seed'/'family'` 不受影响；
-- - 正缓存永久有效：不添加过期时间、TTL 清理或版本历史；未收录负缓存仍在 `catalog_lookup_cache`
--   由应用写入 7 天到期时间；
-- - 不新增表、不改既有列语义、不删除任何历史数据。
--
-- 约束与不变量（应用层校验，数据库强制唯一性）：
-- - 第三方行 `family_id IS NULL`（由既有的 scope/family CHECK 保证）；
-- - `source_image_url` 与 `source_image_fetched_at` 只服务服务端商品图准备与新鲜度判断，不进入客户端 DTO；
-- - 同一条码最多一条第三方正缓存，条码映射由 `product_barcodes` 维护。
--
-- 幂等与前置：全部使用 IF NOT EXISTS；唯一索引前先清理历史重复来源（缓存数据，保留更新时间最新行），
-- 重复执行结果一致；迁移运行器包裹事务与 advisory lock。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.5/§7.8、
-- docs/architecture/backend/inventory-and-catalog.md §7.3/§7.5。

-- ---------------------------------------------------------------------------
-- ① 商品公共字段与服务端内部源图字段
-- ---------------------------------------------------------------------------
ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS manufacturer text NULL;
ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS description text NULL;
ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS source_image_url text NULL;
ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS source_image_fetched_at timestamptz NULL;

-- ---------------------------------------------------------------------------
-- ② 来源唯一：只允许 third_party_cache 且 source_ref 非空
-- 唯一索引创建前清理同来源重复缓存行；product_barcodes 由既有外键级联删除。
-- ---------------------------------------------------------------------------
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY source_ref
           ORDER BY updated_at DESC, id DESC
         ) AS rn
    FROM catalog_products
   WHERE scope = 'third_party_cache'
     AND source_ref IS NOT NULL
)
DELETE FROM catalog_products p
USING ranked r
WHERE p.id = r.id
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_products_third_party_source_ref
  ON catalog_products (source_ref)
  WHERE scope = 'third_party_cache' AND source_ref IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：四列存在；部分唯一索引存在；third_party_cache 下同 source_ref 重复计数为 0。
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'catalog_products'
--    AND column_name IN ('manufacturer','description','source_image_url','source_image_fetched_at')
--  ORDER BY column_name;
-- SELECT indexname FROM pg_indexes
--  WHERE schemaname = 'public' AND tablename = 'catalog_products'
--    AND indexname = 'uq_catalog_products_third_party_source_ref';
-- SELECT source_ref, count(*)
--   FROM catalog_products
--  WHERE scope = 'third_party_cache' AND source_ref IS NOT NULL
--  GROUP BY source_ref HAVING count(*) > 1;
