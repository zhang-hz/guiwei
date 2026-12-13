-- 0032 系统模型库基础：作用域、库键与系统快照版本（系统库 P1）。
--
-- 目的：让系统模型（不属于任何家庭）与家庭模型共用同一模型域、同一生成器与同一发布机制。
-- 本迁移只做「加列/加约束/加索引」的扩张（expand）：既有家庭路径的写入语义不变，旧镜像可在
-- 新 schema 上继续运行；不删除、不重命名任何既有列，空库与旧库均可一次迁移到位。
--
-- 语义与边界：
-- - `model_workspaces.scope`：`family`（默认）或 `system`；系统工作区不绑定家庭与物品，
--   `family_id` 因此允许为空。约束 `(scope = 'family') = (family_id IS NOT NULL)` 保证两个字段
--   不会出现「系统作用域却带家庭」或「家庭作用域却没有家庭」的分叉。
-- - `runs.scope`：生产 Run 的作用域归因；系统 Run 为 `family_id = NULL` + `scope = 'system'`。
--   运行面仍以 `runs.status/waiting_reason` 表达状态，本列只用于筛选与成本归因。
-- - `ai_usage.scope`：系统调用的成本归因；`family_id` 允许为空。`library_batch_id` 在 P2 批次表
--   建立前只保留无外键列（P2 迁移再补 FK），避免本迁移前向引用尚不存在的表。
-- - `clay_models.library_key`：系统模型的稳定业务键（如 `system.usb-cable`），同一目标重新生成
--   时按该键复用模型、只追加 revision；部分唯一索引排除软删行，家庭模型该列为 NULL。
-- - `catalog_snapshots.library_version`：系统快照对应的 Library Release 版本（家庭快照恒为 NULL）。
--
-- 幂等：列/索引使用 `IF NOT EXISTS`；`DROP NOT NULL` 天然可重入；约束用 `DO` 块先查 `pg_constraint`
-- 再添加。迁移运行器外层单事务 + advisory lock，本文件不自开事务、不执行数据回填。
--
-- 依赖：`model_workspaces`/`runs`/`ai_usage`/`clay_models`/`catalog_snapshots` 均由更早迁移创建。
-- 回滚：应用回滚只切镜像/站点，schema 不随应用回滚；若需移除本迁移新增能力，可删除新增索引与
-- 列并恢复 `family_id NOT NULL`（要求当时不存在系统作用域行），不删除任何既有列。
--
-- 权威设计：docs/progress/system-library-architecture-proposal.md §5、
-- docs/progress/system-library-implementation-plan.md §4（P1）、
-- docs/architecture/implementation/model-harness.md §2/§3/§7、
-- docs/architecture/implementation/data-and-api.md §4.6/§4.7。

-- ---------------------------------------------------------------------------
-- ① 工作区：支持 system 作用域（family_id 可空；系统工作区无 item_id）
-- ---------------------------------------------------------------------------
ALTER TABLE model_workspaces
  ALTER COLUMN family_id DROP NOT NULL;

ALTER TABLE model_workspaces
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'family';

-- P2 批次项 id：批次表尚未建立（P2 迁移创建），这里先保存无外键的归因列，
-- 避免跨迁移前向引用；批次落地后由 P2 迁移补 FK/索引，不回改本文件。
ALTER TABLE model_workspaces
  ADD COLUMN IF NOT EXISTS library_batch_item_id uuid NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'model_workspaces'::regclass
       AND conname = 'ck_model_workspaces_scope'
  ) THEN
    ALTER TABLE model_workspaces
      ADD CONSTRAINT ck_model_workspaces_scope
      CHECK (scope IN ('family', 'system'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'model_workspaces'::regclass
       AND conname = 'ck_model_workspaces_scope_family'
  ) THEN
    ALTER TABLE model_workspaces
      ADD CONSTRAINT ck_model_workspaces_scope_family
      CHECK ((scope = 'family') = (family_id IS NOT NULL));
  END IF;
END $$;

-- 工作区列表/清理按作用域 + 状态筛选（家庭路径继续使用 0021 的 family 索引）。
CREATE INDEX IF NOT EXISTS ix_model_workspaces_scope_status
  ON model_workspaces (scope, status, updated_at DESC);

-- 批次进度查询（P2）按批次项收敛；系统工作区之外该列恒为 NULL。
CREATE INDEX IF NOT EXISTS ix_model_workspaces_library_batch_item
  ON model_workspaces (library_batch_item_id)
  WHERE library_batch_item_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ② Run：作用域归因（系统生产 Run 为 family_id = NULL + scope = 'system'）
-- ---------------------------------------------------------------------------
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'family';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'runs'::regclass
       AND conname = 'ck_runs_scope'
  ) THEN
    ALTER TABLE runs
      ADD CONSTRAINT ck_runs_scope
      CHECK (scope IN ('family', 'system'));
  END IF;
END $$;

-- 管理端系统 Run 列表与审批队列按作用域 + 状态筛选（家庭路径沿用 0008 的 family 索引）。
CREATE INDEX IF NOT EXISTS ix_runs_scope_status
  ON runs (scope, status, created_at DESC);

-- ---------------------------------------------------------------------------
-- ③ AI 用量：系统调用可无家庭（scope = 'system'），批次归因列预留
-- ---------------------------------------------------------------------------
ALTER TABLE ai_usage
  ALTER COLUMN family_id DROP NOT NULL;

ALTER TABLE ai_usage
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'family';

-- P2 批次表尚未建立：先加无外键列，批次迁移落地后再补 FK；注释与 ① 的批次项列一致。
ALTER TABLE ai_usage
  ADD COLUMN IF NOT EXISTS library_batch_id uuid NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ai_usage'::regclass
       AND conname = 'ck_ai_usage_scope'
  ) THEN
    ALTER TABLE ai_usage
      ADD CONSTRAINT ck_ai_usage_scope
      CHECK (scope IN ('family', 'system'));
  END IF;
END $$;

-- 管理台按作用域查看成本/用量（家庭路径沿用 0008 的 family 索引）。
CREATE INDEX IF NOT EXISTS ix_ai_usage_scope_created
  ON ai_usage (scope, created_at DESC);

-- ---------------------------------------------------------------------------
-- ④ 系统模型稳定键：同一 library_key 只对应一个未删除模型
-- ---------------------------------------------------------------------------
ALTER TABLE clay_models
  ADD COLUMN IF NOT EXISTS library_key text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_clay_models_library_key
  ON clay_models (library_key)
  WHERE library_key IS NOT NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- ⑤ 系统目录快照：记录 Library Release 版本（家庭快照恒为 NULL）
-- ---------------------------------------------------------------------------
ALTER TABLE catalog_snapshots
  ADD COLUMN IF NOT EXISTS library_version text NULL;

CREATE INDEX IF NOT EXISTS ix_catalog_snapshots_library_version
  ON catalog_snapshots (library_version)
  WHERE scope = 'system';
