-- 0007 文件、上传、模型文档、基础形状与审查（media / models 模块拥有的表）。
--
-- 初始迁移拆分规则（B-02）：不写跨表 REFERENCES；外键统一在 0009 添加。
-- 关键语义（data-and-api.md §4.8）：
-- - 模型引用必须带 revision：model_documents 主键 (id, revision)，引用方以 (model_id, model_revision) 复合外键关联。
-- - 文件内容寻址：files.storage_key 唯一；committed 状态下 sha256 唯一（软删后允许重新上传同内容）。
-- - upload_parts 为 P1 分片上传预留；首版只实现 api_stream，表结构先落库以保证契约稳定。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4.6。

CREATE TABLE IF NOT EXISTS files (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  storage_key text NOT NULL UNIQUE,
  sha256 bytea NOT NULL,
  mime text NOT NULL,
  original_name text NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  kind text NOT NULL CHECK (
    kind IN (
      'item_photo', 'item_photo_display', 'item_photo_thumb', 'cabinet_photo',
      'room_cover', 'avatar', 'reference_source', 'model_thumb', 'model_preview', 'export_archive'
    )
  ),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'committed', 'deleted')),
  source text NULL,
  width integer NULL,
  height integer NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz NULL,
  deleted_at timestamptz NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_files_sha_committed
  ON files (sha256) WHERE state = 'committed' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_files_sha ON files (sha256);
CREATE INDEX IF NOT EXISTS ix_files_family_kind ON files (family_id, kind, created_at DESC);

CREATE TABLE IF NOT EXISTS file_refs (
  file_id uuid NOT NULL,
  owner_type text NOT NULL CHECK (
    owner_type IN (
      'item', 'item_photo', 'cabinet', 'room', 'catalog_entry',
      'model_document', 'model_review', 'export_job', 'user_avatar'
    )
  ),
  owner_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, owner_type, owner_id)
);
CREATE INDEX IF NOT EXISTS ix_file_refs_owner ON file_refs (owner_type, owner_id);

CREATE TABLE IF NOT EXISTS upload_sessions (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (
    kind IN ('item_photo', 'avatar', 'cabinet_photo', 'room_cover', 'reference_source', 'export_archive')
  ),
  mode text NOT NULL DEFAULT 'api_stream' CHECK (mode IN ('api_stream', 'api_resumable', 'presigned')),
  declared_name text NULL,
  declared_mime text NOT NULL,
  declared_size bigint NOT NULL CHECK (declared_size > 0),
  sha256_expected bytea NULL,
  received_bytes bigint NOT NULL DEFAULT 0,
  part_size integer NULL,
  total_parts integer NULL,
  received_parts integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'aborted', 'expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_upload_sessions_open
  ON upload_sessions (expires_at) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS upload_parts (
  id uuid PRIMARY KEY,
  upload_id uuid NOT NULL,
  part_no integer NOT NULL CHECK (part_no >= 1),
  sha256 bytea NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (upload_id, part_no)
);
CREATE INDEX IF NOT EXISTS ix_upload_parts_upload ON upload_parts (upload_id, part_no);

CREATE TABLE IF NOT EXISTS model_documents (
  id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision >= 1),
  family_id uuid NULL,
  doc jsonb NOT NULL,
  content_hash bytea NOT NULL,
  format_version integer NOT NULL,
  compiler_version text NOT NULL,
  generator text NULL,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'available', 'deprecated', 'archived')),
  triangle_count integer NULL CHECK (triangle_count >= 0),
  draw_calls integer NULL CHECK (draw_calls >= 0),
  source text NOT NULL,
  license jsonb NULL,
  credit text NULL,
  review jsonb NULL,
  thumb_file_id uuid NULL,
  preview_file_ids uuid[] NOT NULL DEFAULT '{}',
  reference_file_ids uuid[] NOT NULL DEFAULT '{}',
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, revision),
  UNIQUE (id, revision, content_hash)
);
CREATE INDEX IF NOT EXISTS ix_model_documents_family_status
  ON model_documents (family_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS base_shapes (
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  family_id uuid NULL,
  name text NOT NULL,
  category text NOT NULL,
  definition jsonb NOT NULL,
  content_hash bytea NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'deprecated', 'archived')),
  license jsonb NULL,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version),
  UNIQUE (id, version, content_hash)
);

-- 审查证据：AI/人工/家庭预览/抽检，绑定模型 revision；run_id 指向生产 Run（若有）。
CREATE TABLE IF NOT EXISTS model_reviews (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  model_id uuid NOT NULL,
  revision integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ai_review', 'human_review', 'family_preview', 'sampling')),
  reviewer_user_id uuid NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected', 'changes_requested')),
  score numeric(4, 3) NULL CHECK (score >= 0 AND score <= 1),
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  call_version text NULL,
  notes text NULL,
  run_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_model_reviews_model
  ON model_reviews (model_id, revision, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_model_reviews_family ON model_reviews (family_id, created_at DESC);

CREATE TABLE IF NOT EXISTS model_sessions (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  run_id uuid NULL,
  model_key text NOT NULL,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_model_sessions_run ON model_sessions (run_id);

CREATE TABLE IF NOT EXISTS tool_artifacts (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  run_id uuid NULL,
  tool_call_id text NULL,
  canonical_value jsonb NOT NULL,
  content_text text NULL,
  refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  truncated boolean NOT NULL DEFAULT false,
  next_cursor text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_tool_artifacts_run ON tool_artifacts (run_id);
