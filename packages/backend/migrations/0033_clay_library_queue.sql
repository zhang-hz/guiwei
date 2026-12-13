-- 0033 系统模型库队列：目标、批次与批次项（系统库 P2）。
--
-- 目的：把"要生成什么"从一次性 API 提交变成可暂停/重试/观测的队列：
-- 目标（targets）保存管理员维护的生成目标；批次（batches）与批次项（batch_items）把目标编排成
-- 系统生成 Run，进度、评分、失败原因与审批结果落在批次项上。目标只在生成时按 `library_key`
-- 查找/创建系统模型（复用 0032 的稳定键），不提前创建模型身份。
--
-- 语义与边界：
-- - `clay_library_targets.library_key` 是目标到系统模型的稳定映射（如 `system.usb-cable`），
--   由 API 从 `modelId` 或 `targetKey/displayName` 的 ASCII slug 推导；唯一约束防止同一模型被
--   两个目标重复定义。`target_key` 是管理台稳定业务键（唯一）。
-- - 目标状态：queued → generating → review → approved/rejected；失败 failed；暂停 paused。
--   删除只允许未进入批次的 target（应用层校验；外键 RESTRICT 兜底）。
-- - 批次状态：draft → queued → running ⇄ paused → completed/completed_with_failures/failed/canceled。
--   批次项：queued → running → ready_for_review → approved/rejected；needs_revision 回 running；
--   失败 failed；取消 canceled。
-- - `budget`/`summary` 为 JSONB：预算由管理台写入（`maxUsd`/`maxModelCalls`），summary 由批次
--   服务维护（targetCount/succeeded/failed/costUsd），DTO 仍以实时聚合为准。
-- - 本迁移同时补齐 0032 预留的无外键归因列（`model_workspaces.library_batch_item_id`、
--   `ai_usage.library_batch_id`）；列已存在，仅追加 FK，不修改业务列。
--
-- 幂等：建表/索引 `IF NOT EXISTS`；FK 用 `DO` 块先查 `pg_constraint` 再添加。
-- 迁移运行器外层单事务 + advisory lock，本文件不自开事务、不执行数据回填。
--
-- 回滚：应用回滚只切镜像/站点，schema 不随应用回滚；如需移除，按 batch_items → batches →
-- targets 顺序 DROP（会丢失队列与批次历史，不影响已生成 revision/发布）。
--
-- 权威设计：docs/progress/system-library-architecture-proposal.md §5/§6、
-- docs/progress/system-library-implementation-plan.md §4（P2）、
-- docs/architecture/implementation/data-and-api.md §4.6/§4.7。

-- ---------------------------------------------------------------------------
-- ① 目标队列
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clay_library_targets (
  id uuid PRIMARY KEY,
  target_key text NOT NULL UNIQUE,
  library_key text NOT NULL UNIQUE,
  display_name text NOT NULL,
  category text NOT NULL,
  shape text NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  tags text[] NOT NULL DEFAULT '{}'::text[],
  explicit_requirements text NOT NULL DEFAULT '',
  default_dims_cm jsonb NOT NULL,
  default_color text NOT NULL,
  reference_file_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  priority integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'generating', 'review', 'approved', 'rejected', 'failed', 'paused')),
  created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_clay_library_targets_dims CHECK (jsonb_array_length(default_dims_cm) = 3),
  CONSTRAINT ck_clay_library_targets_color CHECK (default_color ~ '^#[0-9a-fA-F]{6}$'),
  CONSTRAINT ck_clay_library_targets_name CHECK (char_length(display_name) BETWEEN 1 AND 80),
  CONSTRAINT ck_clay_library_targets_key CHECK (char_length(target_key) BETWEEN 1 AND 80),
  CONSTRAINT ck_clay_library_targets_library_key CHECK (char_length(library_key) BETWEEN 1 AND 80)
);

CREATE INDEX IF NOT EXISTS ix_clay_library_targets_status_priority
  ON clay_library_targets (status, priority DESC, created_at, id);
CREATE INDEX IF NOT EXISTS ix_clay_library_targets_created
  ON clay_library_targets (created_at, id);
CREATE INDEX IF NOT EXISTS ix_clay_library_targets_library_key
  ON clay_library_targets (library_key);
-- FK 支撑索引：created_by → users(id)
CREATE INDEX IF NOT EXISTS ix_clay_library_targets_created_by
  ON clay_library_targets (created_by) WHERE created_by IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ② 批次
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clay_library_batches (
  id uuid PRIMARY KEY,
  batch_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'queued', 'running', 'paused', 'completed',
                      'completed_with_failures', 'failed', 'canceled')),
  concurrency integer NOT NULL DEFAULT 1 CHECK (concurrency BETWEEN 1 AND 4),
  budget jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz NULL,
  finished_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_clay_library_batches_status_created
  ON clay_library_batches (status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS ix_clay_library_batches_created
  ON clay_library_batches (created_at DESC, id);
-- FK 支撑索引：created_by → users(id)
CREATE INDEX IF NOT EXISTS ix_clay_library_batches_created_by
  ON clay_library_batches (created_by) WHERE created_by IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ③ 批次项
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clay_library_batch_items (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES clay_library_batches(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES clay_library_targets(id) ON DELETE RESTRICT,
  run_id uuid NULL REFERENCES runs(id) ON DELETE SET NULL,
  job_id uuid NULL REFERENCES jobs(id) ON DELETE SET NULL,
  model_id uuid NULL REFERENCES clay_models(id) ON DELETE SET NULL,
  revision integer NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'ready_for_review', 'needs_revision',
                      'approved', 'rejected', 'failed', 'canceled')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  score numeric(4,3) NULL CHECK (score IS NULL OR (score >= 0 AND score <= 1)),
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_clay_library_batch_items_target UNIQUE (batch_id, target_id)
);

CREATE INDEX IF NOT EXISTS ix_clay_library_batch_items_batch_status
  ON clay_library_batch_items (batch_id, status, created_at, id);
CREATE INDEX IF NOT EXISTS ix_clay_library_batch_items_run
  ON clay_library_batch_items (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_clay_library_batch_items_target
  ON clay_library_batch_items (target_id);
-- FK 支撑索引：job_id → jobs(id)、model_id → clay_models(id)
CREATE INDEX IF NOT EXISTS ix_clay_library_batch_items_job
  ON clay_library_batch_items (job_id) WHERE job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_clay_library_batch_items_model
  ON clay_library_batch_items (model_id) WHERE model_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ④ 补齐 0032 预留归因列的外键（列已存在，仅追约束；不修改列语义）
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'model_workspaces'::regclass
       AND conname = 'fk_model_workspaces_library_batch_item'
  ) THEN
    ALTER TABLE model_workspaces
      ADD CONSTRAINT fk_model_workspaces_library_batch_item
      FOREIGN KEY (library_batch_item_id)
      REFERENCES clay_library_batch_items(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ai_usage'::regclass
       AND conname = 'fk_ai_usage_library_batch'
  ) THEN
    ALTER TABLE ai_usage
      ADD CONSTRAINT fk_ai_usage_library_batch
      FOREIGN KEY (library_batch_id)
      REFERENCES clay_library_batches(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ai_usage.library_batch_id → clay_library_batches(id) 的 FK 支撑索引。
CREATE INDEX IF NOT EXISTS ix_ai_usage_library_batch
  ON ai_usage (library_batch_id) WHERE library_batch_id IS NOT NULL;
