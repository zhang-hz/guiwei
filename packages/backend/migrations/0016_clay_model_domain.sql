-- 0016 Clay 原生模型域：模型/修订/发布台账 + 复用表改造（一次性硬切，expand）。
--
-- 背景：模型域从旧 assembly（model_documents/base_shapes）切换为 Clay（source + IR）。
-- 本迁移使用「先建新域、再重建复用表」的硬切方式；旧表 model_documents/base_shapes 保留到
-- 0017 删除，使 0016 失败时可单独回滚（旧模型域仍可用）。
--
-- 权威设计：docs/progress/ai-clay-codegen/implementation/02-data-and-api.md §3.1；
-- 04-data-contracts.md §2。执行由迁移运行器包裹事务（文件内不写 BEGIN/COMMIT）。
-- 兼容约定：全部对象使用 IF EXISTS / IF NOT EXISTS / DROP ... CASCADE，可重复执行；
-- 文件引用不写跨表外键（沿用 0007→0009 的「建表后集中加外键」约定，新表直接内联 REFERENCES）。

-- ---------------------------------------------------------------------------
-- 0) 防御性清理（一次性硬切；旧模型数据为 0，仅清理旧行避免 CHECK/FK 冲突）
-- ---------------------------------------------------------------------------
-- 旧任务类型（model.*）不在新词表内；未迁移到 Clay 的旧行直接删除（运行器事务内）。
DELETE FROM jobs WHERE type LIKE 'model.%';
-- 旧模型/旧基础形状/旧目录条目的文件引用（owner_type 旧词表）；这些资产属于旧 assembly。
DELETE FROM file_refs WHERE owner_type IN ('model_document', 'base_shape', 'catalog_entry');
-- 旧模型绑定在 model_documents 上；解绑后由系统占位/重新选择模型承接（不伪造绑定）。
UPDATE items SET model_id = NULL, model_revision = NULL WHERE model_id IS NOT NULL;
-- 旧系统快照引用旧目录条目；硬切后由 Clay seed 生成系统快照 v1。
DELETE FROM catalog_snapshot_entries;
DELETE FROM catalog_snapshots;

-- ---------------------------------------------------------------------------
-- ① 模型身份（语义身份 + 展示字段；不表达发布状态）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clay_models (
  id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('system', 'family')),
  family_id uuid NULL REFERENCES families(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 40),
  shape_category text NULL,
  tags text[] NOT NULL DEFAULT '{}',
  default_dims_cm jsonb NOT NULL CHECK (jsonb_array_length(default_dims_cm) = 3),
  default_color text NOT NULL DEFAULT '#D8C7B2'
    CHECK (default_color ~ '^#[0-9a-fA-F]{6}$'),
  cover_file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL,
  packaging_of uuid NULL REFERENCES clay_models(id) ON DELETE SET NULL,
  license jsonb NULL,
  credit text NULL CHECK (credit IS NULL OR char_length(credit) <= 200),
  model_status text NOT NULL DEFAULT 'active'
    CHECK (model_status IN ('active', 'deprecated', 'archived')),
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  updated_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  CHECK ((scope = 'family') = (family_id IS NOT NULL)),
  CHECK (packaging_of IS NULL OR packaging_of <> id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_clay_models_family_name
  ON clay_models (family_id, lower(name))
  WHERE family_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_clay_models_scope_status
  ON clay_models (scope, model_status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_clay_models_name_trgm
  ON clay_models USING gin (name gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- ② 不可变 revision（source + IR + 版本向量 + 统计；内容列只 INSERT）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clay_model_revisions (
  model_id uuid NOT NULL REFERENCES clay_models(id) ON DELETE CASCADE,
  revision int NOT NULL CHECK (revision >= 1),
  revision_hash bytea NOT NULL,
  source_hash bytea NOT NULL,
  ir_hash bytea NOT NULL,
  source text NOT NULL,
  source_bytes int NOT NULL CHECK (source_bytes BETWEEN 1 AND 49152),
  ir jsonb NOT NULL,
  ir_bytes int NOT NULL CHECK (ir_bytes BETWEEN 1 AND 262144),
  kit_version text NOT NULL,
  clay_ir_version int NOT NULL CHECK (clay_ir_version >= 1),
  compiler_version text NOT NULL,
  sandbox_version text NOT NULL,
  quality_profile text NOT NULL DEFAULT 'standard' CHECK (quality_profile = 'standard'),
  compile_color text NOT NULL CHECK (compile_color ~ '^#[0-9a-fA-F]{6}$'),
  compile_dims_cm jsonb NOT NULL CHECK (jsonb_array_length(compile_dims_cm) = 3),
  node_count int NOT NULL CHECK (node_count BETWEEN 1 AND 160),
  part_count int NOT NULL CHECK (part_count BETWEEN 1 AND 48),
  triangle_count int NOT NULL CHECK (triangle_count BETWEEN 1 AND 80000),
  origin text NOT NULL CHECK (origin IN ('ai_generated', 'human_edited', 'system')),
  generator text NULL CHECK (generator IS NULL OR char_length(generator) <= 80),
  run_id uuid NULL REFERENCES runs(id) ON DELETE SET NULL,
  reference_file_ids uuid[] NOT NULL DEFAULT '{}',
  review_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  palette_remap jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'available', 'deprecated', 'archived')),
  render_key text NULL CHECK (render_key IS NULL OR render_key ~ '^[0-9a-f]{64}$'),
  thumb_file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL,
  preview_file_ids uuid[] NOT NULL DEFAULT '{}',
  created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (model_id, revision),
  UNIQUE (model_id, revision_hash)
);
CREATE INDEX IF NOT EXISTS ix_clay_revisions_model_status
  ON clay_model_revisions (model_id, status, revision DESC);
CREATE INDEX IF NOT EXISTS ix_clay_revisions_ir_hash
  ON clay_model_revisions (ir_hash);
CREATE INDEX IF NOT EXISTS ix_clay_revisions_kit
  ON clay_model_revisions (kit_version, clay_ir_version, status);

-- ---------------------------------------------------------------------------
-- ③ 目录条目瘦表重建（发布状态唯一载体；展示字段归 clay_models）
--    0 模型数据前提：先删旧快照条目与旧条目（如演练库有数据请先备份）。
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS catalog_snapshot_entries;
DROP TABLE IF EXISTS catalog_entries CASCADE;
CREATE TABLE catalog_entries (
  id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('system', 'family')),
  family_id uuid NULL REFERENCES families(id) ON DELETE CASCADE,
  model_id uuid NOT NULL REFERENCES clay_models(id) ON DELETE CASCADE,
  model_revision int NOT NULL,
  publication_id uuid NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'validated', 'in_review', 'approved',
                      'published', 'deprecated', 'archived', 'rejected')),
  review_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  preview_confirmed_at timestamptz NULL,
  preview_confirmed_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz NULL,
  published_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  note text NULL CHECK (note IS NULL OR char_length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  CHECK ((scope = 'family') = (family_id IS NOT NULL)),
  FOREIGN KEY (model_id, model_revision)
    REFERENCES clay_model_revisions (model_id, revision) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_entries_model
  ON catalog_entries (model_id, scope) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_entries_published
  ON catalog_entries (model_id, scope) WHERE status = 'published' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_catalog_entries_scope_status
  ON catalog_entries (scope, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_catalog_entries_family
  ON catalog_entries (family_id, status) WHERE family_id IS NOT NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- ④ 发布台账（release 记录，只两态；发布状态仍以 catalog_entries.status 为准）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clay_publications (
  id uuid PRIMARY KEY,
  entry_id uuid NOT NULL,
  model_id uuid NOT NULL,
  revision int NOT NULL,
  scope text NOT NULL CHECK (scope IN ('system', 'family')),
  family_id uuid NULL REFERENCES families(id) ON DELETE CASCADE,
  publication_no int NOT NULL CHECK (publication_no >= 1),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'superseded')),
  snapshot_id uuid NULL REFERENCES catalog_snapshots(id) ON DELETE SET NULL,
  review_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  published_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz NULL,
  superseded_by uuid NULL REFERENCES clay_publications(id) ON DELETE SET NULL,
  note text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entry_id, publication_no),
  CHECK ((scope = 'family') = (family_id IS NOT NULL)),
  FOREIGN KEY (model_id, revision)
    REFERENCES clay_model_revisions (model_id, revision) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_clay_publications_live
  ON clay_publications (entry_id) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS ix_clay_publications_model
  ON clay_publications (model_id, published_at DESC);
CREATE INDEX IF NOT EXISTS ix_clay_publications_family
  ON clay_publications (family_id, published_at DESC) WHERE family_id IS NOT NULL;
-- 循环引用：条目当前 publication 的外键在两张表都创建后补加。
ALTER TABLE catalog_entries DROP CONSTRAINT IF EXISTS fk_catalog_entries_publication;
ALTER TABLE catalog_entries ADD CONSTRAINT fk_catalog_entries_publication
  FOREIGN KEY (publication_id) REFERENCES clay_publications(id) ON DELETE SET NULL;
ALTER TABLE clay_publications DROP CONSTRAINT IF EXISTS fk_clay_publications_entry;
ALTER TABLE clay_publications ADD CONSTRAINT fk_clay_publications_entry
  FOREIGN KEY (entry_id) REFERENCES catalog_entries(id) ON DELETE CASCADE;

-- 快照条目重建（绑定 entry + publication + revision + 冻结 manifest）
CREATE TABLE catalog_snapshot_entries (
  snapshot_id uuid NOT NULL REFERENCES catalog_snapshots(id) ON DELETE CASCADE,
  catalog_entry_id uuid NOT NULL REFERENCES catalog_entries(id) ON DELETE RESTRICT,
  publication_id uuid NOT NULL REFERENCES clay_publications(id) ON DELETE RESTRICT,
  model_id uuid NOT NULL,
  model_revision int NOT NULL,
  sort_order int NOT NULL DEFAULT 0,
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (snapshot_id, catalog_entry_id),
  FOREIGN KEY (model_id, model_revision)
    REFERENCES clay_model_revisions (model_id, revision) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS ix_snapshot_entries_model
  ON catalog_snapshot_entries (model_id, model_revision);
CREATE INDEX IF NOT EXISTS ix_snapshot_entries_publication
  ON catalog_snapshot_entries (publication_id);

-- ---------------------------------------------------------------------------
-- ⑤ 审查证据表重建（0 数据；外键 (model_id, revision) 指向 Clay revision）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS model_reviews;
CREATE TABLE model_reviews (
  id uuid PRIMARY KEY,
  family_id uuid NULL REFERENCES families(id) ON DELETE CASCADE,
  model_id uuid NOT NULL,
  revision int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ai_review', 'human_review', 'family_preview', 'sampling')),
  reviewer_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected', 'changes_requested')),
  score numeric(4, 3) NULL CHECK (score >= 0 AND score <= 1),
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  call_version text NULL,
  notes text NULL,
  run_id uuid NULL REFERENCES runs(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (model_id, revision)
    REFERENCES clay_model_revisions (model_id, revision) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_model_reviews_model
  ON model_reviews (model_id, revision, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_model_reviews_family
  ON model_reviews (family_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- ⑥ 物品绑定外键改指 Clay revision
-- ---------------------------------------------------------------------------
ALTER TABLE items DROP CONSTRAINT IF EXISTS fk_items_model;
ALTER TABLE items ADD CONSTRAINT fk_items_model
  FOREIGN KEY (model_id, model_revision)
  REFERENCES clay_model_revisions (model_id, revision) ON DELETE RESTRICT;

-- ---------------------------------------------------------------------------
-- ⑦ 文件引用：owner_type 词表更新 + owner_revision（模型资产按 revision 引用）
-- ---------------------------------------------------------------------------
ALTER TABLE file_refs DROP CONSTRAINT IF EXISTS file_refs_owner_type_check;
ALTER TABLE file_refs DROP CONSTRAINT IF EXISTS file_refs_file_id_owner_type_owner_id_key;
ALTER TABLE file_refs
  ADD COLUMN IF NOT EXISTS owner_revision int NULL
  CHECK (owner_revision IS NULL OR owner_revision >= 1);
ALTER TABLE file_refs ADD CONSTRAINT file_refs_owner_type_check CHECK (owner_type IN (
  'item', 'item_photo', 'cabinet', 'room', 'clay_model', 'clay_model_revision',
  'clay_publication', 'model_review', 'export_job', 'user_avatar'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_file_refs_owner
  ON file_refs (file_id, owner_type, owner_id, owner_revision) NULLS NOT DISTINCT;
DROP INDEX IF EXISTS ix_file_refs_owner;
CREATE INDEX ix_file_refs_owner
  ON file_refs (owner_type, owner_id, owner_revision);

-- ---------------------------------------------------------------------------
-- ⑧ 任务类型词表：model.* → clay.*
-- ---------------------------------------------------------------------------
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_type_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_type_check CHECK (type IN (
  'media.thumbnail', 'media.gc',
  'clay.generate', 'clay.render', 'clay.review', 'clay.publish',
  'clay.continue', 'clay.batch', 'clay.recompile',
  'search.index.item', 'search.reindex.family',
  'ai.storage_advice', 'ai.memory.aggregate',
  'export.family', 'notify.reminder.scan', 'ops.cleanup'));
