-- 0037 模型库：统一 Model/Revision/工作台/环境状态物理 schema 与 family 数据迁移。
-- 目的：把模型库详细设计的物理映射落地为表、约束、索引与运行所需的多态引用类型，并把旧 Clay
-- 模型域（clay_models / clay_model_revisions）中 scope='family' 的模型与 revision 迁入新表，
-- 使物品既有 (model_id, model_revision) 绑定可以解析到新的 revision 内容摘要。
-- 范围与边界（与 docs/architecture/implementation/model-library.md §3/§14 对应）：
-- - 新建 models / model_revisions / model_batches / model_targets / model_runs / library_state
--   与旧 revision 号到新内容摘要的迁移桥表 model_revision_legacy_map；
-- - 扩展 file_refs 多态引用词表与 owner_revision 口径（revision 资产以 content_digest 归属）；
-- - 只迁移 family 作用域数据；system 作用域、目录条目、发布台账、审核/证据历史、快照与工作台历史
--   不迁移，system 内容由发行物导入重建；
-- - 旧表与旧列一律不删除；退役清单位于文件末尾“P2-09 删除清单”，由模型库服务接管后执行；
-- - 迁移中不写旧表（clay_* / catalog_*）的持久业务列，只读取数据并写新表；file_refs 只追加新
--   owner_type 的引用，不删除既有引用。
-- 关键不变量（数据库强制部分）：
-- - scope 与 family_id 恒匹配：system 时 family_id 为空，family 时必填；
-- - models.current_revision_digest 通过复合外键 (id, current_revision_digest) 指向本模型的 revision；
-- - 当前指针非空时 published_at 非空、为空时两者皆空（published_by 因身份域硬删用户时置空，仅在
--   指针非空时允许存在）；(model_id, content_digest) 是 revision 身份，审核状态与审核时间成对；
-- - 同一模型同时至多一个未终结 target；每个 target 至多一个 run（唯一索引即 0..1）；
-- - run 成功必须有 content_digest，终态必须有 finished_at；library_state 恰好一行（id=1）。
-- content_digest 由登记环境计算，旧数据由本迁移补齐。迁移使用的规范化定义为
-- `'sha256:' || encode(sha256(convert_to(jsonb::text, 'UTF8')), 'hex')`，其中 jsonb 对象为：
--   { format: 'guiwei.model-revision-content', formatVersion: 1, runtimeProfile, sourceDigest,
--     irAssetDigest, assets: [按 role、digest 升序], versionVector }
-- 其中 sourceDigest = 'sha256:'||hex(旧 source_hash)、irAssetDigest = 'sha256:'||hex(旧 ir_hash)；
-- 资产清单来自旧 revision 的 thumb_file_id（preview_hero）与 preview_file_ids（front/right/back/left，
-- 按数组顺序）以及恒有的 ir 项。content_digest 是迁移签发的不可变身份：内容链后续重编译产生新摘要，
-- 新登记入口必须使用同一规范化口径（见文件末尾迁移对账说明）。
-- 迁移对账：文件末尾“迁移前计数与迁移后对账”注释块给出可重复执行的只读 SQL；迁移事务内另用断言
-- fail-closed 校验计数、当前指针、审核状态与绑定可解析性。
-- 权威设计：docs/architecture/backend/model-library.md、
-- docs/architecture/implementation/model-library.md §3/§14、
-- docs/architecture/backend/database-invariants.md I1–I6、
-- docs/architecture/backend/migration-checklist.md。

-- ① 模型：作用域 + 公开元数据 + 当前发布指针
CREATE TABLE IF NOT EXISTS models (
  id uuid NOT NULL,
  scope text NOT NULL,
  family_id uuid NULL,
  name text NOT NULL,
  description text NULL,
  category text NULL,
  tags text[] NOT NULL DEFAULT '{}'::text[],
  cover_asset_digest text NULL,
  current_revision_digest text NULL,
  published_at timestamptz NULL,
  published_by uuid NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_models_id PRIMARY KEY (id),
  CONSTRAINT fk_models_family FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
  CONSTRAINT fk_models_published_by FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_models_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_models_scope CHECK (scope IN ('system', 'family')),
  CONSTRAINT ck_models_scope_family CHECK ((scope = 'system') = (family_id IS NULL)),
  CONSTRAINT ck_models_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT ck_models_description_length CHECK (description IS NULL OR char_length(description) <= 2000),
  CONSTRAINT ck_models_category_length CHECK (category IS NULL OR char_length(category) BETWEEN 1 AND 64),
  CONSTRAINT ck_models_tags_cardinality CHECK (cardinality(tags) <= 20),
  CONSTRAINT ck_models_cover_digest CHECK (cover_asset_digest IS NULL OR cover_asset_digest ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT ck_models_current_revision_digest CHECK (current_revision_digest IS NULL OR current_revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  -- 指针、发布时间与发布者成对；发布者允许因身份域硬删用户而置空，因此只做单向约束。
  CONSTRAINT ck_models_published_at_pair CHECK ((current_revision_digest IS NULL) = (published_at IS NULL)),
  CONSTRAINT ck_models_published_by_pointer CHECK (published_by IS NULL OR current_revision_digest IS NOT NULL),
  CONSTRAINT ck_models_version CHECK (version >= 1)
);

-- 目录读投影：system / family 两个过滤谓词共用 updated_at DESC, id DESC 排序。
CREATE INDEX IF NOT EXISTS ix_models_scope_updated_at
  ON models (scope, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_models_catalog_system
  ON models (updated_at DESC, id DESC)
  WHERE scope = 'system' AND current_revision_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_models_catalog_family
  ON models (family_id, updated_at DESC, id DESC)
  WHERE scope = 'family' AND current_revision_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_models_created_by
  ON models (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_models_published_by
  ON models (published_by) WHERE published_by IS NOT NULL;

-- ② 生产批次：不导出、不进入目录，只汇总 target
CREATE TABLE IF NOT EXISTS model_batches (
  id uuid NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_model_batches_id PRIMARY KEY (id),
  CONSTRAINT fk_model_batches_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_model_batches_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT ck_model_batches_status CHECK (status IN ('open', 'running', 'done', 'failed', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS ix_model_batches_status_created
  ON model_batches (status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS ix_model_batches_created_by
  ON model_batches (created_by) WHERE created_by IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ③ 生产目标：只引用模型，不复制作用域；同一模型至多一个未终结目标
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS model_targets (
  id uuid NOT NULL,
  model_id uuid NOT NULL,
  batch_id uuid NULL,
  item_id uuid NULL,
  spec jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_model_targets_id PRIMARY KEY (id),
  CONSTRAINT fk_model_targets_model FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
  CONSTRAINT fk_model_targets_batch FOREIGN KEY (batch_id) REFERENCES model_batches(id) ON DELETE SET NULL,
  CONSTRAINT fk_model_targets_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE SET NULL,
  CONSTRAINT fk_model_targets_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_model_targets_spec_object CHECK (jsonb_typeof(spec) = 'object'),
  CONSTRAINT ck_model_targets_status CHECK (status IN (
    'queued', 'running', 'review_pending', 'done', 'failed', 'cancelled'))
);

-- 未终结 target 的部分唯一索引：queued/running/review_pending 期间同模型只允许一个。
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_targets_active
  ON model_targets (model_id)
  WHERE status IN ('queued', 'running', 'review_pending');
CREATE INDEX IF NOT EXISTS ix_model_targets_model_created
  ON model_targets (model_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_model_targets_batch
  ON model_targets (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_model_targets_item
  ON model_targets (item_id) WHERE item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_model_targets_created_by
  ON model_targets (created_by) WHERE created_by IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ④ 生成运行：每个 target 至多一个 run（0..1）；成功候选写 content_digest
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS model_runs (
  id uuid NOT NULL,
  target_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  execution_ref text NULL,
  content_digest text NULL,
  error_code text NULL,
  error_summary text NULL,
  cancel_requested_at timestamptz NULL,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz NULL,
  finished_at timestamptz NULL,
  CONSTRAINT pk_model_runs_id PRIMARY KEY (id),
  CONSTRAINT fk_model_runs_target FOREIGN KEY (target_id) REFERENCES model_targets(id) ON DELETE CASCADE,
  CONSTRAINT fk_model_runs_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_model_runs_status CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  CONSTRAINT ck_model_runs_content_digest CHECK (content_digest IS NULL OR content_digest ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT ck_model_runs_execution_ref CHECK (execution_ref IS NULL OR char_length(execution_ref) BETWEEN 1 AND 200),
  CONSTRAINT ck_model_runs_error_code CHECK (error_code IS NULL OR char_length(error_code) BETWEEN 1 AND 64),
  CONSTRAINT ck_model_runs_error_summary CHECK (error_summary IS NULL OR char_length(error_summary) <= 2000),
  -- 成功必须登记候选摘要；非成功不得携带摘要是同一约束的另一方向。
  CONSTRAINT ck_model_runs_succeeded_digest CHECK ((status = 'succeeded') = (content_digest IS NOT NULL)),
  -- 终态必须写 finished_at；非终态不得提前写。
  CONSTRAINT ck_model_runs_finished_at CHECK (
    (status IN ('succeeded', 'failed', 'cancelled')) = (finished_at IS NOT NULL))
);

-- 每个 target 至多一个 run：唯一索引即 0..1，比“活跃 run 部分唯一”更强，覆盖并发兜底。
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_runs_target
  ON model_runs (target_id);
CREATE INDEX IF NOT EXISTS ix_model_runs_status_created
  ON model_runs (status, created_at)
  WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS ix_model_runs_created_by
  ON model_runs (created_by) WHERE created_by IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ⑤ revision：不可变内容 + 审核当前状态 + 资产清单
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS model_revisions (
  model_id uuid NOT NULL,
  content_digest text NOT NULL,
  runtime_profile text NOT NULL,
  source_digest text NULL,
  source_ref text NULL,
  ir_asset_digest text NOT NULL,
  assets jsonb NOT NULL,
  version_vector jsonb NOT NULL,
  measurements jsonb NOT NULL DEFAULT '{}'::jsonb,
  evaluation jsonb NOT NULL DEFAULT '{}'::jsonb,
  review_status text NOT NULL DEFAULT 'pending',
  review_note text NULL,
  reviewed_at timestamptz NULL,
  reviewed_by uuid NULL,
  registered_by_run_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_model_revisions PRIMARY KEY (model_id, content_digest),
  CONSTRAINT fk_model_revisions_model FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
  CONSTRAINT fk_model_revisions_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_model_revisions_registered_by_run FOREIGN KEY (registered_by_run_id)
    REFERENCES model_runs(id) ON DELETE SET NULL,
  CONSTRAINT ck_model_revisions_content_digest CHECK (content_digest ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT ck_model_revisions_runtime_profile CHECK (char_length(runtime_profile) BETWEEN 1 AND 64),
  CONSTRAINT ck_model_revisions_source_digest CHECK (source_digest IS NULL OR source_digest ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT ck_model_revisions_source_ref CHECK (source_ref IS NULL OR char_length(source_ref) BETWEEN 1 AND 1024),
  CONSTRAINT ck_model_revisions_ir_digest CHECK (ir_asset_digest ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT ck_model_revisions_assets_array CHECK (
    jsonb_typeof(assets) = 'array' AND jsonb_array_length(assets) >= 1),
  -- ir 资产在 ir_asset_digest 与清单中双写，二者必须一致。
  CONSTRAINT ck_model_revisions_assets_ir CHECK (
    assets @> jsonb_build_array(jsonb_build_object('role', 'ir', 'digest', ir_asset_digest))),
  CONSTRAINT ck_model_revisions_version_vector CHECK (jsonb_typeof(version_vector) = 'object'),
  CONSTRAINT ck_model_revisions_measurements CHECK (jsonb_typeof(measurements) = 'object'),
  CONSTRAINT ck_model_revisions_evaluation CHECK (jsonb_typeof(evaluation) = 'object'),
  CONSTRAINT ck_model_revisions_review_status CHECK (review_status IN ('pending', 'approved', 'rejected')),
  CONSTRAINT ck_model_revisions_review_note CHECK (review_note IS NULL OR char_length(review_note) <= 2000),
  -- 审核状态与审核时间成对；pending 时 reviewed_by 必须为空，非 pending 允许因身份域硬删用户而置空。
  CONSTRAINT ck_model_revisions_review_pair CHECK (
    (review_status = 'pending') = (reviewed_at IS NULL)
    AND (review_status <> 'pending' OR reviewed_by IS NULL))
);

CREATE INDEX IF NOT EXISTS ix_model_revisions_model_created
  ON model_revisions (model_id, created_at DESC, content_digest DESC);
CREATE INDEX IF NOT EXISTS ix_model_revisions_approved_profile
  ON model_revisions (runtime_profile) WHERE review_status = 'approved';
CREATE INDEX IF NOT EXISTS ix_model_revisions_reviewed_by
  ON model_revisions (reviewed_by) WHERE reviewed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_model_revisions_registered_by_run
  ON model_revisions (registered_by_run_id) WHERE registered_by_run_id IS NOT NULL;

-- 当前指针复合外键：必须在 model_revisions 建表之后补加，保证指针只能指向本模型的 revision。
ALTER TABLE models DROP CONSTRAINT IF EXISTS fk_models_current_revision;
ALTER TABLE models ADD CONSTRAINT fk_models_current_revision
  FOREIGN KEY (id, current_revision_digest)
  REFERENCES model_revisions (model_id, content_digest);

-- ---------------------------------------------------------------------------
-- ⑥ 环境级状态单例：当前 RuntimeProfile、目录版本、最近导入发行物提示
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS library_state (
  id smallint NOT NULL DEFAULT 1,
  active_runtime_profile text NOT NULL,
  catalog_version bigint NOT NULL DEFAULT 1,
  current_release_digest text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_library_state_id PRIMARY KEY (id),
  CONSTRAINT ck_library_state_singleton CHECK (id = 1),
  CONSTRAINT ck_library_state_profile_length CHECK (char_length(active_runtime_profile) BETWEEN 1 AND 64),
  CONSTRAINT ck_library_state_catalog_version CHECK (catalog_version > 0),
  CONSTRAINT ck_library_state_release_digest CHECK (
    current_release_digest IS NULL OR current_release_digest ~ '^sha256:[0-9a-f]{64}$')
);

-- 环境初始化创建唯一行；当前 RuntimeProfile 是内容链工具链契约的稳定标识，只能由 preflight +
-- cutover 修改。此处取设计示例中的 `clay-runtime/4`；模型库服务必须以同一标识读写当前值。
INSERT INTO library_state (id, active_runtime_profile, catalog_version)
VALUES (1, 'clay-runtime/4', 1)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- ⑦ 迁移桥：旧 revision 号 → 新内容摘要
--    物品绑定仍保存在 items(model_id, model_revision)；本表只在迁移窗口内提供可解析路径，
--    模型库服务把绑定改写为 revision 摘要后删除（见末尾 P2-09 删除清单）。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS model_revision_legacy_map (
  model_id uuid NOT NULL,
  legacy_revision integer NOT NULL,
  content_digest text NOT NULL,
  CONSTRAINT pk_model_revision_legacy_map PRIMARY KEY (model_id, legacy_revision),
  CONSTRAINT fk_model_revision_legacy_map_revision FOREIGN KEY (model_id, content_digest)
    REFERENCES model_revisions (model_id, content_digest) ON DELETE CASCADE,
  CONSTRAINT uq_model_revision_legacy_map_digest UNIQUE (model_id, content_digest),
  CONSTRAINT ck_model_revision_legacy_map_revision CHECK (legacy_revision >= 1),
  CONSTRAINT ck_model_revision_legacy_map_digest CHECK (content_digest ~ '^sha256:[0-9a-f]{64}$')
);

-- ---------------------------------------------------------------------------
-- ⑧ 文件引用：新增 revision 资产与导入暂存两类 owner_type；owner_revision 改为内容摘要口径
--    - model_revision：owner_id = model_id，owner_revision = revision content_digest；
--    - model_release_staging：导入暂存资产，owner_id 由导入流程定义，owner_revision = 摘要；
--    - 旧 owner_type 词表与旧 revision 号引用保留原值，待旧表/旧服务退役时清理。
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  legacy_constraint text;
BEGIN
  -- 旧 owner_revision 为 integer 且带 >= 1 的 CHECK；改类型前必须先移除该约束。
  FOR legacy_constraint IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'file_refs'::regclass
       AND contype = 'c'
       AND conname <> 'ck_file_refs_owner_revision'
       AND pg_get_constraintdef(oid) LIKE '%owner_revision%'
  LOOP
    EXECUTE format('ALTER TABLE file_refs DROP CONSTRAINT %I', legacy_constraint);
  END LOOP;
  ALTER TABLE file_refs DROP CONSTRAINT IF EXISTS ck_file_refs_owner_type;
END $$;

ALTER TABLE file_refs
  ALTER COLUMN owner_revision TYPE text USING owner_revision::text;

ALTER TABLE file_refs
  ADD CONSTRAINT ck_file_refs_owner_type CHECK (owner_type IN (
    'item', 'item_photo', 'cabinet', 'room', 'clay_model', 'clay_model_revision',
    'clay_publication', 'model_review', 'export_job', 'user_avatar', 'import_upload',
    'model_revision', 'model_release_staging'
  ));

-- 新词表必须带内容摘要；旧词表的 owner_revision 只能是历史 revision 序号或空。
ALTER TABLE file_refs
  ADD CONSTRAINT ck_file_refs_owner_revision CHECK (
    (owner_type IN ('model_revision', 'model_release_staging')
      AND owner_revision IS NOT NULL
      AND owner_revision ~ '^sha256:[0-9a-f]{64}$')
    OR (owner_type NOT IN ('model_revision', 'model_release_staging')
        AND (owner_revision IS NULL OR owner_revision ~ '^[1-9][0-9]*$'))
  );

-- ---------------------------------------------------------------------------
-- ⑨ 迁移前计数（迁移对账基线；同时供迁移日志与末尾只读复算使用）
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE _ml_p1_migration_counts (
  name text PRIMARY KEY,
  value bigint NOT NULL
) ON COMMIT DROP;

INSERT INTO _ml_p1_migration_counts (name, value) VALUES
  ('family_models',
   (SELECT count(*) FROM clay_models WHERE scope = 'family' AND deleted_at IS NULL)),
  ('family_revisions',
   (SELECT count(*) FROM clay_model_revisions r
      JOIN clay_models m ON m.id = r.model_id
     WHERE m.scope = 'family' AND m.deleted_at IS NULL)),
  ('family_published_entries',
   (SELECT count(*) FROM catalog_entries e
      JOIN clay_models m ON m.id = e.model_id
     WHERE e.scope = 'family' AND e.status = 'published' AND e.deleted_at IS NULL
       AND m.scope = 'family' AND m.deleted_at IS NULL)),
  ('system_models',
   (SELECT count(*) FROM clay_models WHERE scope = 'system' AND deleted_at IS NULL)),
  ('system_revisions',
   (SELECT count(*) FROM clay_model_revisions r
      JOIN clay_models m ON m.id = r.model_id
     WHERE m.scope = 'system' AND m.deleted_at IS NULL)),
  ('item_bindings',
   (SELECT count(*) FROM items WHERE model_id IS NOT NULL));

-- 迁移前置校验：发布台账无法确定发布者时 fail-closed，避免静默丢掉当前指针。
DO $$
DECLARE
  v_missing_actor bigint;
BEGIN
  SELECT count(*) INTO v_missing_actor
    FROM catalog_entries e
    JOIN clay_models m ON m.id = e.model_id
   WHERE e.scope = 'family' AND e.status = 'published' AND e.deleted_at IS NULL
     AND m.scope = 'family' AND m.deleted_at IS NULL
     AND COALESCE(e.published_by, e.preview_confirmed_by, m.created_by) IS NULL;
  IF v_missing_actor > 0 THEN
    RAISE EXCEPTION '模型库迁移前置校验失败：% 个已发布 family 模型无法确定发布者', v_missing_actor
      USING HINT = '请先在旧目录条目/模型中补齐 published_by 或 created_by 后再执行迁移';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- ⑩ family 模型迁移：保留 id、公开元数据、创建/更新信息与目录封面
--    当前指针在 revision 迁移完成后回填；旧 model_status / deleted_at / library_key / aliases /
--    default_dims_cm / default_color / packaging_of / license / credit 没有新模型字段承接，
--    随旧表退役删除（不遗失模型身份、内容、当前指针与绑定）。
-- ---------------------------------------------------------------------------
INSERT INTO models (
  id, scope, family_id, name, description, category, tags, cover_asset_digest,
  current_revision_digest, published_at, published_by, version, created_by, created_at, updated_at)
SELECT
  m.id,
  'family',
  m.family_id,
  m.name,
  NULL,
  m.category,
  m.tags,
  CASE WHEN f.sha256 IS NULL THEN NULL ELSE 'sha256:' || encode(f.sha256, 'hex') END,
  NULL,
  NULL,
  NULL,
  GREATEST(m.version, 1),
  m.created_by,
  m.created_at,
  m.updated_at
FROM clay_models m
LEFT JOIN files f
  ON f.id = m.cover_file_id AND f.state = 'committed' AND f.deleted_at IS NULL
WHERE m.scope = 'family' AND m.deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- ⑪ family revision 迁移：内容摘要、RuntimeProfile、Source/IR 摘要、资产清单、
--    版本向量、测量、评价摘要；旧内联 Source 不进入新库（source_ref 为空，表示不可重编译）。
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE _ml_p1_revisions (
  model_id uuid NOT NULL,
  legacy_revision integer NOT NULL,
  content_digest text NOT NULL,
  runtime_profile text NOT NULL,
  source_digest text NULL,
  ir_asset_digest text NOT NULL,
  assets jsonb NOT NULL,
  version_vector jsonb NOT NULL,
  measurements jsonb NOT NULL,
  evaluation jsonb NOT NULL,
  created_at timestamptz NOT NULL
) ON COMMIT DROP;

INSERT INTO _ml_p1_revisions (
  model_id, legacy_revision, content_digest, runtime_profile, source_digest,
  ir_asset_digest, assets, version_vector, measurements, evaluation, created_at)
WITH
migrated_models AS (
  SELECT m.id
    FROM clay_models m
   WHERE m.scope = 'family' AND m.deleted_at IS NULL
),
asset_rows AS (
  -- 缩略/hero 图（旧 thumb_file_id 实际存 hero 1024）作为 preview_hero。
  SELECT
    r.model_id,
    r.revision,
    'preview_hero'::text AS role,
    0 AS ordinal,
    'sha256:' || encode(f.sha256, 'hex') AS digest,
    f.size_bytes::bigint AS size_bytes,
    f.mime
  FROM clay_model_revisions r
  JOIN migrated_models m ON m.id = r.model_id
  JOIN files f ON f.id = r.thumb_file_id AND f.state = 'committed' AND f.deleted_at IS NULL
  UNION ALL
  -- 技术四视图按旧数组顺序映射为 front/right/back/left。
  SELECT
    r.model_id,
    r.revision,
    (ARRAY['preview_front', 'preview_right', 'preview_back', 'preview_left'])[v.ordinal::int],
    0,
    'sha256:' || encode(f.sha256, 'hex'),
    f.size_bytes::bigint,
    f.mime
  FROM clay_model_revisions r
  JOIN migrated_models m ON m.id = r.model_id
  CROSS JOIN LATERAL unnest(r.preview_file_ids) WITH ORDINALITY AS v(file_id, ordinal)
  JOIN files f ON f.id = v.file_id AND f.state = 'committed' AND f.deleted_at IS NULL
  WHERE v.ordinal::int <= 4
  UNION ALL
  -- 旧 IR 内联于 revision；摘要取 ir_hash，字节由内容链后续重新登记为内容寻址资产。
  SELECT
    r.model_id,
    r.revision,
    'ir'::text,
    0,
    'sha256:' || encode(r.ir_hash, 'hex'),
    r.ir_bytes::bigint,
    'application/json'::text
  FROM clay_model_revisions r
  JOIN migrated_models m ON m.id = r.model_id
),
revision_assets AS (
  SELECT
    model_id,
    revision,
    jsonb_agg(
      jsonb_build_object(
        'digest', digest,
        'role', role,
        'ordinal', ordinal,
        'sizeBytes', size_bytes,
        'mime', mime)
      ORDER BY role, digest) AS assets
  FROM asset_rows
  GROUP BY model_id, revision
),
revision_content AS (
  SELECT
    r.model_id,
    r.revision,
    jsonb_build_object(
      'format', 'guiwei.model-revision-content',
      'formatVersion', 1,
      'runtimeProfile', s.active_runtime_profile,
      'sourceDigest', 'sha256:' || encode(r.source_hash, 'hex'),
      'irAssetDigest', 'sha256:' || encode(r.ir_hash, 'hex'),
      'assets', a.assets,
      'versionVector', jsonb_build_object(
        'irVersion', r.clay_ir_version,
        'kitVersion', r.kit_version,
        'compilerVersion', r.compiler_version,
        'sandboxVersion', r.sandbox_version,
        'qualityProfile', r.quality_profile)
    ) AS content
  FROM clay_model_revisions r
  JOIN migrated_models m ON m.id = r.model_id
  JOIN revision_assets a ON a.model_id = r.model_id AND a.revision = r.revision
  CROSS JOIN library_state s
  WHERE s.id = 1
)
SELECT
  c.model_id,
  c.revision,
  'sha256:' || encode(sha256(convert_to(c.content::text, 'UTF8')), 'hex'),
  c.content ->> 'runtimeProfile',
  c.content ->> 'sourceDigest',
  c.content ->> 'irAssetDigest',
  c.content -> 'assets',
  c.content -> 'versionVector',
  jsonb_build_object(
    'sizeCm', r.compile_dims_cm,
    'triangles', r.triangle_count,
    'nodes', r.node_count,
    'parts', r.part_count),
  CASE WHEN jsonb_typeof(r.review_summary) = 'object' THEN r.review_summary ELSE '{}'::jsonb END,
  r.created_at
FROM revision_content c
JOIN clay_model_revisions r ON r.model_id = c.model_id AND r.revision = c.revision;

INSERT INTO model_revisions (
  model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
  assets, version_vector, measurements, evaluation, review_status, review_note,
  reviewed_at, reviewed_by, registered_by_run_id, created_at)
SELECT
  model_id, content_digest, runtime_profile, source_digest, NULL, ir_asset_digest,
  assets, version_vector, measurements, evaluation, 'pending', NULL,
  NULL, NULL, NULL, created_at
FROM _ml_p1_revisions
ORDER BY model_id, legacy_revision;

-- 旧 revision 号与新摘要的映射：物品绑定解析与后续绑定改写都依赖它。
INSERT INTO model_revision_legacy_map (model_id, legacy_revision, content_digest)
SELECT model_id, legacy_revision, content_digest
FROM _ml_p1_revisions;

-- 审核当前状态：不迁移审核历史与证据行，只把旧发布台账可推导的当前状态落到 revision 上。
-- 优先级：目录条目当前 revision（approved/published/rejected）→ 历史发布记录（approved）。
-- 已发布或曾发布的 revision 视为 approved；旧目录条目标记 rejected 的 revision 视为 rejected；
-- 其余保持 pending（等待新审核，fail-closed）。审核时间取条目预览确认/发布时间。
WITH candidates AS (
  SELECT
    e.model_id,
    e.model_revision AS legacy_revision,
    1 AS priority,
    CASE WHEN e.status = 'rejected' THEN 'rejected' ELSE 'approved' END AS review_status,
    COALESCE(e.preview_confirmed_at, e.published_at, e.updated_at) AS reviewed_at,
    COALESCE(e.preview_confirmed_by, e.published_by) AS reviewed_by
  FROM catalog_entries e
  JOIN clay_models m ON m.id = e.model_id
   AND m.scope = 'family' AND m.deleted_at IS NULL
  WHERE e.scope = 'family' AND e.deleted_at IS NULL
    AND e.status IN ('approved', 'published', 'rejected')
  UNION ALL
  SELECT
    p.model_id,
    p.revision,
    2,
    'approved',
    p.published_at,
    p.published_by
  FROM clay_publications p
  JOIN clay_models m ON m.id = p.model_id
   AND m.scope = 'family' AND m.deleted_at IS NULL
  WHERE p.status IN ('published', 'superseded')
),
picked_review AS (
  SELECT DISTINCT ON (model_id, legacy_revision)
    model_id, legacy_revision, review_status, reviewed_at, reviewed_by
  FROM candidates
  ORDER BY model_id, legacy_revision, priority
)
UPDATE model_revisions r
   SET review_status = p.review_status,
       reviewed_at = COALESCE(p.reviewed_at, r.created_at),
       reviewed_by = p.reviewed_by
  FROM picked_review p
  JOIN model_revision_legacy_map map
    ON map.model_id = p.model_id AND map.legacy_revision = p.legacy_revision
 WHERE r.model_id = map.model_id AND r.content_digest = map.content_digest;

-- 当前发布指针：旧目录条目 status='published' 是唯一“当前发布”真值；下架/归档/草稿不产生指针。
-- published_at 取旧条目发布时间；发布者缺失已在前面 fail-closed。
WITH published_entries AS (
  SELECT
    e.model_id,
    map.content_digest,
    COALESCE(e.published_at, e.preview_confirmed_at, e.updated_at) AS published_at,
    COALESCE(e.published_by, e.preview_confirmed_by, m.created_by) AS published_by,
    COALESCE(e.published_at, e.updated_at) AS updated_at
  FROM catalog_entries e
  JOIN clay_models m ON m.id = e.model_id
   AND m.scope = 'family' AND m.deleted_at IS NULL
  JOIN model_revision_legacy_map map
    ON map.model_id = e.model_id AND map.legacy_revision = e.model_revision
  WHERE e.scope = 'family' AND e.status = 'published' AND e.deleted_at IS NULL
)
UPDATE models nm
   SET current_revision_digest = p.content_digest,
       published_at = p.published_at,
       published_by = p.published_by,
       updated_at = GREATEST(nm.updated_at, p.updated_at)
  FROM published_entries p
 WHERE nm.id = p.model_id AND nm.scope = 'family';

-- revision 资产引用：把仍存在的预览/缩略文件登记为 model_revision 引用（摘要口径）。
-- 旧 owner_type='clay_model_revision' 的引用保留到旧服务退役，二者在媒体 GC 下同样保护文件。
INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
SELECT DISTINCT
  ref.file_id,
  'model_revision',
  map.model_id,
  map.content_digest
FROM (
  SELECT r.model_id, r.revision, r.thumb_file_id AS file_id
    FROM clay_model_revisions r
    JOIN clay_models m ON m.id = r.model_id
   WHERE m.scope = 'family' AND m.deleted_at IS NULL
     AND r.thumb_file_id IS NOT NULL
  UNION ALL
  SELECT r.model_id, r.revision, v.file_id
    FROM clay_model_revisions r
    JOIN clay_models m ON m.id = r.model_id
    CROSS JOIN LATERAL unnest(r.preview_file_ids) AS v(file_id)
   WHERE m.scope = 'family' AND m.deleted_at IS NULL
) ref
JOIN model_revision_legacy_map map
  ON map.model_id = ref.model_id AND map.legacy_revision = ref.revision
JOIN files f
  ON f.id = ref.file_id AND f.state = 'committed' AND f.deleted_at IS NULL
ON CONFLICT (file_id, owner_type, owner_id, owner_revision) DO NOTHING;

-- ---------------------------------------------------------------------------
-- ⑫ 迁移后对账（fail-closed）：计数一致、当前指针可解析、绑定无悬空、system 不迁移
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_expected_family_models bigint;
  v_expected_family_revisions bigint;
  v_expected_published bigint;
  v_actual_models bigint;
  v_actual_revisions bigint;
  v_actual_published bigint;
  v_actual_system_models bigint;
  v_actual_legacy_map bigint;
  v_unmapped_bindings bigint;
  v_unapproved_current bigint;
BEGIN
  SELECT value INTO v_expected_family_models FROM _ml_p1_migration_counts WHERE name = 'family_models';
  SELECT value INTO v_expected_family_revisions FROM _ml_p1_migration_counts WHERE name = 'family_revisions';
  SELECT value INTO v_expected_published FROM _ml_p1_migration_counts WHERE name = 'family_published_entries';

  SELECT count(*) INTO v_actual_models FROM models;
  SELECT count(*) INTO v_actual_revisions FROM model_revisions;
  SELECT count(*) INTO v_actual_published
    FROM models WHERE scope = 'family' AND current_revision_digest IS NOT NULL;
  SELECT count(*) INTO v_actual_system_models FROM models WHERE scope = 'system';
  SELECT count(*) INTO v_actual_legacy_map FROM model_revision_legacy_map;

  IF v_actual_models <> v_expected_family_models THEN
    RAISE EXCEPTION '模型库迁移对账失败：family 模型数 期望 % 实际 %',
      v_expected_family_models, v_actual_models;
  END IF;
  IF v_actual_revisions <> v_expected_family_revisions THEN
    RAISE EXCEPTION '模型库迁移对账失败：family revision 数 期望 % 实际 %',
      v_expected_family_revisions, v_actual_revisions;
  END IF;
  IF v_actual_legacy_map <> v_expected_family_revisions THEN
    RAISE EXCEPTION '模型库迁移对账失败：旧 revision 映射数 期望 % 实际 %',
      v_expected_family_revisions, v_actual_legacy_map;
  END IF;
  IF v_actual_published <> v_expected_published THEN
    RAISE EXCEPTION '模型库迁移对账失败：当前发布指针数 期望 % 实际 %',
      v_expected_published, v_actual_published;
  END IF;
  IF v_actual_system_models <> 0 THEN
    RAISE EXCEPTION '模型库迁移不迁移 system 数据，但新表出现 % 个 system 模型', v_actual_system_models;
  END IF;
  IF (SELECT count(*) FROM library_state) <> 1 THEN
    RAISE EXCEPTION '模型库环境状态必须是唯一行';
  END IF;

  -- 物品绑定：所有指向已迁移 family 模型的 (model_id, model_revision) 必须能在桥表中解析。
  SELECT count(*) INTO v_unmapped_bindings
    FROM items i
   WHERE i.model_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM model_revision_legacy_map map
        WHERE map.model_id = i.model_id AND map.legacy_revision = i.model_revision);
  IF v_unmapped_bindings > 0 THEN
    RAISE EXCEPTION '模型库迁移对账失败：% 条物品绑定无法解析到新 revision', v_unmapped_bindings
      USING HINT = '绑定指向 system 模型或已删除模型；需先保留/清理这些绑定再迁移';
  END IF;

  -- 当前指针必须指向 approved 的 revision（发布门禁的数据库侧兜底）。
  SELECT count(*) INTO v_unapproved_current
    FROM models m
    JOIN model_revisions r
      ON r.model_id = m.id AND r.content_digest = m.current_revision_digest
   WHERE m.current_revision_digest IS NOT NULL
     AND r.review_status <> 'approved';
  IF v_unapproved_current > 0 THEN
    RAISE EXCEPTION '模型库迁移对账失败：% 个当前指针指向非 approved revision', v_unapproved_current;
  END IF;

  RAISE NOTICE '模型库迁移完成：family 模型 %、revision %、当前发布指针 %、绑定基线 %',
    v_actual_models, v_actual_revisions, v_actual_published,
    (SELECT value FROM _ml_p1_migration_counts WHERE name = 'item_bindings');
END $$;

-- ---------------------------------------------------------------------------
-- 迁移前计数与迁移后对账（只读复算；ops 在迁移窗口与演练后可重复执行，期望均为 0 差异）
-- ---------------------------------------------------------------------------
-- 迁移前基线与迁移后应相等：
--   SELECT
--     (SELECT count(*) FROM clay_models WHERE scope = 'family' AND deleted_at IS NULL)
--       AS old_family_models,
--     (SELECT count(*) FROM models WHERE scope = 'family') AS new_family_models,
--     (SELECT count(*) FROM clay_model_revisions r JOIN clay_models m ON m.id = r.model_id
--       WHERE m.scope = 'family' AND m.deleted_at IS NULL) AS old_family_revisions,
--     (SELECT count(*) FROM model_revisions) AS new_family_revisions,
--     (SELECT count(*) FROM catalog_entries e JOIN clay_models m ON m.id = e.model_id
--       WHERE e.scope = 'family' AND e.status = 'published' AND e.deleted_at IS NULL
--         AND m.scope = 'family' AND m.deleted_at IS NULL) AS old_current_pointers,
--     (SELECT count(*) FROM models WHERE current_revision_digest IS NOT NULL) AS new_current_pointers;
--
-- 迁移后对账（期望全部为 0）：
--   -- 1) 悬空物品绑定：旧 (model_id, model_revision) 无法解析到新 revision。
--   SELECT count(*) FROM items i
--    WHERE i.model_id IS NOT NULL
--      AND NOT EXISTS (SELECT 1 FROM model_revision_legacy_map map
--                       WHERE map.model_id = i.model_id AND map.legacy_revision = i.model_revision);
--   -- 2) 当前指针指向非 approved revision。
--   SELECT count(*) FROM models m JOIN model_revisions r
--       ON r.model_id = m.id AND r.content_digest = m.current_revision_digest
--    WHERE m.current_revision_digest IS NOT NULL AND r.review_status <> 'approved';
--   -- 3) 已发布 family 目录条目没有对应当前指针。
--   SELECT count(*) FROM catalog_entries e JOIN clay_models m ON m.id = e.model_id
--    WHERE e.scope = 'family' AND e.status = 'published' AND e.deleted_at IS NULL
--      AND m.scope = 'family' AND m.deleted_at IS NULL
--      AND NOT EXISTS (SELECT 1 FROM models nm
--                       WHERE nm.id = e.model_id AND nm.current_revision_digest IS NOT NULL);
--   -- 4) 旧 family revision 没有被迁移（以旧表为左表）。
--   SELECT count(*) FROM clay_model_revisions r JOIN clay_models m ON m.id = r.model_id
--    WHERE m.scope = 'family' AND m.deleted_at IS NULL
--      AND NOT EXISTS (SELECT 1 FROM model_revision_legacy_map map
--                       WHERE map.model_id = r.model_id AND map.legacy_revision = r.revision);
--   -- 5) 非 IR 资产摘要缺少对应媒体文件（预览资产完整性）。
--   SELECT count(*) FROM model_revisions rev
--     CROSS JOIN LATERAL jsonb_array_elements(rev.assets) asset
--    WHERE asset ->> 'role' <> 'ir'
--      AND NOT EXISTS (SELECT 1 FROM files f
--                       WHERE 'sha256:' || encode(f.sha256, 'hex') = asset ->> 'digest'
--                         AND f.state = 'committed' AND f.deleted_at IS NULL);
--   -- 6) revision 资产没有 model_revision 引用（IR 资产在迁移后仍缺媒体文件，属已知登记缺口，
--   --    由内容链重新登记后才可发布；本查询用于确认预览资产引用已迁移）。
--   SELECT count(*) FROM model_revisions rev
--     CROSS JOIN LATERAL jsonb_array_elements(rev.assets) asset
--    WHERE asset ->> 'role' <> 'ir'
--      AND NOT EXISTS (SELECT 1 FROM file_refs ref
--                       JOIN files f ON f.id = ref.file_id
--                       WHERE ref.owner_type = 'model_revision'
--                         AND ref.owner_id = rev.model_id
--                         AND ref.owner_revision = rev.content_digest
--                         AND 'sha256:' || encode(f.sha256, 'hex') = asset ->> 'digest');
--
-- 迁移后剩余待办（不属于本迁移，属已知缺口与后续任务）：
-- - system 模型/发行物导入由模型库发行链重建；本迁移不迁移 system 数据。
-- - 旧 revision 的 Source 正文仍在旧表内联列，新 revision.source_ref 为空（不可重编译）；
--   RuntimeProfile 升级 preflight 会把这些内容列为缺口，需要内容链重新生成。
-- - 旧 IR 仍内联在旧表，新 revision 的 ir_asset_digest 已登记但媒体文件缺失，需内容链在发布/升级前
--   把 IR 字节登记为内容寻址资产并补 model_revision 引用。
--
-- ---------------------------------------------------------------------------
-- P2-09 删除清单（模型库服务与旧 API/UI 接管后，在后续迁移中删除；本迁移不执行）
-- ---------------------------------------------------------------------------
-- 表：
--   clay_models、clay_model_revisions（family 数据已迁移、system 数据不迁移）；
--   catalog_entries、catalog_snapshots、catalog_snapshot_entries、clay_publications
--   （旧目录/发布/快照台账；新库只有当前指针，无历史）；
--   model_reviews（审核历史；新库只保留 revision 当前审核状态）；
--   clay_library_releases、clay_library_batch_items、clay_library_batches、clay_library_targets
--   （旧系统库发行/队列）；
--   model_workspaces（旧生成工作区状态；新工作台用 model_targets/model_runs）；
--   model_revision_legacy_map（绑定改写为 revision 摘要后的迁移桥）。
-- 列：
--   items.model_id、items.model_revision、items.model_override（改由物品域新绑定列承载）；
--   file_refs 中 owner_type 为旧模型域词表（clay_model/clay_model_revision/clay_publication/
--   model_review）的行与词表项，以及 owner_revision 中历史 revision 序号数据；
--   clay_models.library_key / catalog_snapshots.library_version / model_workspaces.scope /
--   model_workspaces.library_batch_item_id / ai_usage.library_batch_id / ai_usage.scope /
--   runs.scope 等系统库扩张期兼容列（随旧系统库服务退役）。
-- 前置：删除前必须先完成物品绑定改写（model_revision_legacy_map → revision 摘要）、
--       media GC 引用复核与备份；禁止在绑定仍指向旧表时删除。
