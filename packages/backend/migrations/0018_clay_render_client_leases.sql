-- 0018 客户端优先渲染协调器：渲染客户端在线租约 + 渲染任务租约状态机（P3）。
--
-- 背景：渲染任务默认由已登录、具备 WebGL 的前台客户端领取并在本地渲染；服务端保留兜底
-- renderer（`clay.render` worker 任务）。本迁移只新增协调表，不改既有模型/revision 结构。
--
-- 状态机（clay_render_tasks.state）：
--   queued → claimed（条件更新租约，单客户端持有）
--   claimed → validated（上传校验通过并落媒体，终态）
--   claimed → expired（心跳/租约到期；attempts+1 后回到 queued 或 server_fallback）
--   claimed → queued（客户端主动释放；不增加 attempts）
--   queued/claimed → server_fallback（超过最大尝试/客户端能力缺失；由既有 clay.render 任务兜底）
--   server_fallback → validated（服务端渲染完成后回填结果；或保持终态等待 job 结果）
--   cancelled 仅由管理端/保留使用。
--
-- 权威设计：docs/progress/clay-client-model-system-design.md §5；implementation 04/10。
-- 兼容约定：IF NOT EXISTS / 可重复执行；不写 BEGIN/COMMIT（迁移运行器包裹事务）。

-- ① 渲染客户端（在线租约；客户端只代表「有渲染能力的浏览器会话」）
CREATE TABLE IF NOT EXISTS clay_render_clients (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_key text NOT NULL CHECK (char_length(client_key) BETWEEN 8 AND 64),
  renderer_version text NOT NULL CHECK (char_length(renderer_version) BETWEEN 1 AND 120),
  platform text NOT NULL CHECK (char_length(platform) BETWEEN 1 AND 40),
  max_concurrent int NOT NULL DEFAULT 1 CHECK (max_concurrent BETWEEN 1 AND 4),
  state text NOT NULL DEFAULT 'online' CHECK (state IN ('online', 'draining', 'offline')),
  capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (family_id, user_id, client_key)
);
CREATE INDEX IF NOT EXISTS ix_clay_render_clients_online
  ON clay_render_clients (family_id, expires_at) WHERE state = 'online';

-- ② 渲染任务租约（只派发给单个客户端；租约到期由服务端重排或兜底）
CREATE TABLE IF NOT EXISTS clay_render_tasks (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  -- 协调器任务可能由系统/worker 创建（authoring），此时没有发起用户；客户端任务记录发起用户。
  user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  model_id uuid NOT NULL REFERENCES clay_models(id) ON DELETE CASCADE,
  revision int NOT NULL CHECK (revision >= 1),
  purpose text NOT NULL CHECK (purpose IN ('model_render', 'authoring_preview')),
  ir_hash text NOT NULL CHECK (ir_hash ~ '^[0-9a-f]{64}$'),
  render_key text NULL CHECK (render_key IS NULL OR render_key ~ '^[0-9a-f]{64}$'),
  view_set_version text NOT NULL CHECK (char_length(view_set_version) BETWEEN 1 AND 40),
  views jsonb NOT NULL DEFAULT '[]'::jsonb,
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'claimed', 'validated', 'expired', 'server_fallback', 'failed', 'canceled')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  max_attempts int NOT NULL DEFAULT 2 CHECK (max_attempts BETWEEN 1 AND 5),
  claimed_by uuid NULL REFERENCES clay_render_clients(id) ON DELETE SET NULL,
  lease_token text NULL CHECK (lease_token IS NULL OR char_length(lease_token) BETWEEN 16 AND 96),
  claimed_at timestamptz NULL,
  lease_expires_at timestamptz NULL,
  deadline_at timestamptz NULL,
  completed_at timestamptz NULL,
  result jsonb NULL,
  error jsonb NULL,
  fallback_job_id uuid NULL REFERENCES jobs(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (model_id, revision) REFERENCES clay_model_revisions(model_id, revision) ON DELETE CASCADE
);
-- 同家庭 + 同 revision + 同用途只允许一条活跃任务（客户端/服务端不重复渲染）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_clay_render_tasks_active
  ON clay_render_tasks (family_id, model_id, revision, purpose)
  WHERE state IN ('queued', 'claimed', 'server_fallback');
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_pick
  ON clay_render_tasks (state, purpose, created_at) WHERE state IN ('queued', 'claimed');
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_lease
  ON clay_render_tasks (lease_expires_at) WHERE state = 'claimed';
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_deadline
  ON clay_render_tasks (deadline_at) WHERE state IN ('queued', 'claimed');
