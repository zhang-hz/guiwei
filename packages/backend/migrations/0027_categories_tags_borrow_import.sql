-- 0027 物品域收缩：分类/标签实体化、借还生命周期、审计筛选与 CSV 导入批次（items/inventory/admin 共享）。
--
-- 扩展方式（additive/expand）：只新增列、约束、索引与回填数据，不改既有列语义、不删除数据。
-- 所有语句可重复执行（IF NOT EXISTS / ON CONFLICT / 幂等 UPDATE），空库与已有库都能前向迁移。
--
-- 关键语义：
-- - categories：`family_id IS NULL` 为系统分类（只读）；家庭分类挂在家庭作用域内。
--   分类名以 `路径 / 子路径` 文字保存的存量数据回填为实体层级（最多 3 级）。
-- - tags：家庭作用域；`sort_order` 供目录排序；存量 `attributes.tagLabels` 回填为标签实体与关联。
-- - borrow_records：同一物品最多一条「未归还」记录（部分唯一索引）；归还人/版本/更新时间补齐，
--   供借还 MVP 的并发校验、逾期读取与历史投影使用。
-- - audit_logs：补充动作/实体/结果维度索引，支撑管理台只读审计筛选契约。
-- - item_import_batches/item_import_batch_items：一次 CSV 导入的批次与逐行结果快照，
--   支撑 apply 幂等（同家庭同内容哈希只导入一次）与按批次回滚。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.3、§7.6、§7.7、§7.16；
-- docs/architecture/backend/inventory-and-catalog.md。

-- ---------------------------------------------------------------------------
-- 1. 分类：系统分类种子（与 packages/backend/seed/categories.json 同源，确定性 id）。
--    确定性 UUID 由 `deterministicUuid('system-category', name)` 算法生成；与 seed 写入同一行。
-- ---------------------------------------------------------------------------
INSERT INTO categories (id, family_id, parent_id, name, icon, color, sort_order, is_system)
VALUES
  ('b2afedc4-376c-5e2f-a11a-320933b72de5', NULL, NULL, '厨房', 'utensils', NULL, 0, true),
  ('a82a042a-d554-538a-b8da-e9da4c4a8736', NULL, NULL, '衣物', 'shirt', NULL, 1, true),
  ('ffc0785b-d79e-5c44-a73b-d412e8305d5f', NULL, NULL, '证件', 'id-card', NULL, 2, true),
  ('5eeffc3b-dbfd-5119-9377-d9718e2f4d42', NULL, NULL, '数码', 'laptop', NULL, 3, true),
  ('e796b795-0fb9-5eaa-95e4-d039e25adbc8', NULL, NULL, '露营', 'tent', NULL, 4, true),
  ('3247eff2-1405-50dd-ac23-74f52e3e645f', NULL, NULL, '药品', 'pill', NULL, 5, true),
  ('8ee76ee3-df5b-5dc6-a0d3-3571c68c4b89', NULL, NULL, '文具', 'pencil', NULL, 6, true),
  ('7a18e287-67d9-5e26-8ce5-84496efb8f41', NULL, NULL, '家居', 'house', NULL, 7, true),
  ('db65ac71-05fd-5476-9223-858cfa478972', NULL, NULL, '鞋包', 'shopping-bag', NULL, 8, true)
ON CONFLICT (family_id, parent_id, name) DO NOTHING;

-- 分类目录按家庭+排序读取；物品分类筛选走 (family_id, category_id) 局部索引。
CREATE INDEX IF NOT EXISTS ix_categories_family_sort ON categories (family_id, sort_order, name);
CREATE INDEX IF NOT EXISTS ix_items_family_category
  ON items (family_id, category_id) WHERE deleted_at IS NULL AND category_id IS NOT NULL;

-- 物品中心/管理台的临期筛选与回收站读取索引。
CREATE INDEX IF NOT EXISTS ix_items_family_expires
  ON items (family_id, expires_at) WHERE deleted_at IS NULL AND expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_items_family_deleted
  ON items (family_id, deleted_at DESC) WHERE deleted_at IS NOT NULL;
-- 「我的收藏」列表按收藏时间排序；主键 (member_id, item_id) 不覆盖 created_at 排序。
CREATE INDEX IF NOT EXISTS ix_item_favorites_member_created
  ON item_favorites (member_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. 标签：目录排序字段与索引。
-- ---------------------------------------------------------------------------
ALTER TABLE tags ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS ix_tags_family_sort ON tags (family_id, sort_order, name);

-- ---------------------------------------------------------------------------
-- 3. 存量回填：`attributes.categoryLabel`（如「厨房 / 饮用」）→ 分类实体层级。
--    幂等：先按 (family_id, parent_id, name) 查重，再插入并回写 items.category_id。
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  rec record;
  parts text[];
  parent_cat uuid;
  current_cat uuid;
  level_index integer;
  segment text;
BEGIN
  FOR rec IN
    SELECT i.id AS item_id,
           i.family_id AS family_id,
           btrim(i.attributes->>'categoryLabel') AS label
      FROM items i
     WHERE i.deleted_at IS NULL
       AND i.category_id IS NULL
       AND i.attributes ? 'categoryLabel'
       AND jsonb_typeof(i.attributes->'categoryLabel') = 'string'
       AND btrim(i.attributes->>'categoryLabel') <> ''
  LOOP
    parts := regexp_split_to_array(rec.label, '\s*/\s*');
    parent_cat := NULL;
    FOR level_index IN 1 .. LEAST(COALESCE(array_length(parts, 1), 0), 3) LOOP
      segment := btrim(parts[level_index]);
      CONTINUE WHEN segment = '';
      current_cat := NULL;
      SELECT c.id INTO current_cat
        FROM categories c
       WHERE c.family_id = rec.family_id
         AND c.parent_id IS NOT DISTINCT FROM parent_cat
         AND c.name = segment;
      IF current_cat IS NULL THEN
        INSERT INTO categories (id, family_id, parent_id, name, icon, color, sort_order, is_system)
        VALUES (gen_random_uuid(), rec.family_id, parent_cat, segment, NULL, NULL, 0, false)
        ON CONFLICT (family_id, parent_id, name) DO NOTHING;
        SELECT c.id INTO current_cat
          FROM categories c
         WHERE c.family_id = rec.family_id
           AND c.parent_id IS NOT DISTINCT FROM parent_cat
           AND c.name = segment;
      END IF;
      parent_cat := current_cat;
    END LOOP;
    IF parent_cat IS NOT NULL THEN
      UPDATE items SET category_id = parent_cat WHERE id = rec.item_id;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4. 存量回填：`attributes.tagLabels`（字符串数组）→ tags + item_tags。
-- ---------------------------------------------------------------------------
INSERT INTO tags (id, family_id, name, color, sort_order)
SELECT gen_random_uuid(), src.family_id, src.tag_name, NULL, 0
  FROM (
    SELECT DISTINCT i.family_id AS family_id, btrim(label) AS tag_name
      FROM items i
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(i.attributes->'tagLabels') = 'array'
             THEN i.attributes->'tagLabels' ELSE '[]'::jsonb END) AS label
     WHERE i.deleted_at IS NULL
       AND btrim(label) <> ''
  ) src
ON CONFLICT (family_id, name) DO NOTHING;

INSERT INTO item_tags (item_id, tag_id)
SELECT DISTINCT i.id, t.id
  FROM items i
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(i.attributes->'tagLabels') = 'array'
         THEN i.attributes->'tagLabels' ELSE '[]'::jsonb END) AS label
  JOIN tags t ON t.family_id = i.family_id AND t.name = btrim(label)
 WHERE i.deleted_at IS NULL
   AND btrim(label) <> ''
ON CONFLICT DO NOTHING;

-- 回填后同步检索投影的分类路径与标签名称（不重写 search_text/tsv，避免破坏别名/拼音索引）。
WITH projections AS (
  SELECT i.id AS item_id,
         CASE WHEN cat.id IS NULL THEN NULL
              WHEN cat_parent.id IS NULL THEN cat.name
              ELSE cat_parent.name || ' / ' || cat.name END AS category_path,
         COALESCE(
           (SELECT array_agg(t.name ORDER BY t.name)
              FROM item_tags it JOIN tags t ON t.id = it.tag_id
             WHERE it.item_id = i.id),
           '{}'::text[]
         ) AS tags
    FROM items i
    LEFT JOIN categories cat ON cat.id = i.category_id
    LEFT JOIN categories cat_parent ON cat_parent.id = cat.parent_id
   WHERE i.deleted_at IS NULL
)
UPDATE item_search_index s
   SET category_path = p.category_path,
       tags = p.tags,
       updated_at = now()
  FROM projections p
 WHERE s.item_id = p.item_id
   AND s.deleted_at IS NULL
   AND (s.category_path IS DISTINCT FROM p.category_path OR s.tags IS DISTINCT FROM p.tags);

-- ---------------------------------------------------------------------------
-- 5. 借还：归还人/版本/更新时间、顺序约束、单活跃记录唯一索引与逾期读取索引。
-- ---------------------------------------------------------------------------
ALTER TABLE borrow_records ADD COLUMN IF NOT EXISTS returned_by_member_id uuid NULL;
ALTER TABLE borrow_records ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE borrow_records ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  ALTER TABLE borrow_records
    ADD CONSTRAINT fk_borrow_records_returned_by
    FOREIGN KEY (returned_by_member_id) REFERENCES family_members(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE borrow_records
    ADD CONSTRAINT ck_borrow_records_return_order
    CHECK (returned_at IS NULL OR returned_at >= out_at);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 历史重复活跃借出（并发写入的旧数据）先收敛为「保留最近一条，其余补记归还」，
-- 否则部分唯一索引无法创建；此变换只发生在本迁移，之后由唯一索引兜底。
UPDATE borrow_records b
   SET returned_at = COALESCE(b.returned_at, b.out_at),
       updated_at = now()
 WHERE b.returned_at IS NULL
   AND EXISTS (
     SELECT 1 FROM borrow_records b2
      WHERE b2.item_id = b.item_id
        AND b2.returned_at IS NULL
        AND (b2.out_at, b2.id) > (b.out_at, b.id)
   );

CREATE UNIQUE INDEX IF NOT EXISTS ux_borrow_records_active_item
  ON borrow_records (item_id) WHERE returned_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_borrow_records_family_due
  ON borrow_records (family_id, due_at) WHERE returned_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_borrow_records_family_out
  ON borrow_records (family_id, out_at DESC);
CREATE INDEX IF NOT EXISTS ix_borrow_records_returned_by
  ON borrow_records (returned_by_member_id);

-- ---------------------------------------------------------------------------
-- 6. 审计：管理台只读筛选（动作/实体/结果）需要的组合索引。
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_audit_logs_family_action_created
  ON audit_logs (family_id, action, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_audit_logs_family_entity_created
  ON audit_logs (family_id, entity_type, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_audit_logs_family_result_created
  ON audit_logs (family_id, result, created_at DESC);

-- ---------------------------------------------------------------------------
-- 7. CSV 导入批次：apply 幂等（同家庭同内容哈希只允许一次）与按批次回滚。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS item_import_batches (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  content_hash text NOT NULL,
  file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL,
  row_count integer NOT NULL DEFAULT 0,
  created_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'applied'
    CHECK (status IN ('applied', 'rolled_back', 'partially_rolled_back')),
  created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rolled_back_at timestamptz NULL,
  rolled_back_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (family_id, request_id),
  UNIQUE (family_id, content_hash)
);
CREATE INDEX IF NOT EXISTS ix_item_import_batches_family_created
  ON item_import_batches (family_id, created_at DESC);

CREATE TABLE IF NOT EXISTS item_import_batch_items (
  batch_id uuid NOT NULL REFERENCES item_import_batches(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  item_version integer NOT NULL,
  PRIMARY KEY (batch_id, item_id)
);
CREATE INDEX IF NOT EXISTS ix_item_import_batch_items_item
  ON item_import_batch_items (item_id);
-- 外键首列索引（0015/0019 的审计口径：外键首列必须有可用索引，0027 新增外键同样适用）。
CREATE INDEX IF NOT EXISTS ix_item_import_batches_file_id ON item_import_batches (file_id);
CREATE INDEX IF NOT EXISTS ix_item_import_batches_created_by ON item_import_batches (created_by);
CREATE INDEX IF NOT EXISTS ix_item_import_batches_rolled_back_by ON item_import_batches (rolled_back_by);
