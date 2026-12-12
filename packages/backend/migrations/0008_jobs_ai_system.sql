-- 0008 任务、Run、AI、提醒、通知与系统表（jobs / ai / audit 基础设施拥有）。
--
-- 初始迁移拆分规则（B-02）：不写跨表 REFERENCES；外键统一在 0009 添加。
-- 关键语义（data-and-api.md §4.8）：
-- - 执行状态的唯一来源是 jobs/runs；queued 是唯一排队态；dead 需运维重放入队。
-- - 只追加表：run_steps、job_events、audit_logs（应用层禁止 UPDATE/DELETE）。
-- - 唯一索引含可空列时使用 NULLS NOT DISTINCT（ai_cache、idempotency_keys、notifications）。
-- - jobs.cancel_requested_at 在本表创建时即存在；0010 使用 IF NOT EXISTS 兼容既有库。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4.7。

CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  type text NOT NULL CHECK (
    type IN (
      'media.thumbnail', 'media.gc', 'model.generate', 'model.render', 'model.review',
      'model.publish', 'model.continue', 'model.batch', 'search.index.item', 'search.reindex.family',
      'ai.storage_advice', 'ai.memory.aggregate', 'export.family', 'notify.reminder.scan', 'ops.cleanup'
    )
  ),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'done', 'dead', 'canceled')),
  priority integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  stage text NULL,
  idempotency_key text NULL,
  cancel_requested_at timestamptz NULL,
  last_error jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_jobs_claim ON jobs (priority DESC, run_at ASC) WHERE status = 'queued';
CREATE UNIQUE INDEX IF NOT EXISTS uq_jobs_idem_active
  ON jobs (family_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL AND status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS ix_jobs_family_status ON jobs (family_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_jobs_dead ON jobs (created_at DESC) WHERE status = 'dead';
CREATE INDEX IF NOT EXISTS ix_jobs_cancel_requested ON jobs (status, cancel_requested_at);

CREATE TABLE IF NOT EXISTS runs (
  id uuid PRIMARY KEY,
  job_id uuid NULL,
  family_id uuid NULL,
  kind text NOT NULL CHECK (kind IN ('runtime', 'production')),
  capability text NULL,
  profile text NOT NULL,
  profile_version integer NULL,
  call_version text NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'waiting_human', 'done', 'failed', 'canceled')),
  waiting_reason text NULL,
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  output jsonb NULL,
  error jsonb NULL,
  checkpoint jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_runs_job ON runs (job_id);
-- 一个 job 至多一条生产 Run（运行时 Run 不受限）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_runs_job_production ON runs (job_id) WHERE kind = 'production';
CREATE INDEX IF NOT EXISTS ix_runs_family_status ON runs (family_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_runs_waiting ON runs (created_at) WHERE status = 'waiting_human';

CREATE TABLE IF NOT EXISTS run_steps (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq >= 1),
  type text NOT NULL CHECK (type IN ('model', 'tool', 'human', 'stage')),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, seq)
);

CREATE TABLE IF NOT EXISTS job_events (
  id bigserial PRIMARY KEY,
  job_id uuid NOT NULL,
  seq bigint NOT NULL,
  event text NOT NULL CHECK (event IN ('progress', 'done', 'error')),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, seq)
);
CREATE INDEX IF NOT EXISTS ix_job_events_job ON job_events (job_id, seq);
CREATE INDEX IF NOT EXISTS ix_job_events_created ON job_events (created_at);

CREATE TABLE IF NOT EXISTS profiles (
  id text NOT NULL,
  version integer NOT NULL,
  definition jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version)
);

CREATE TABLE IF NOT EXISTS profile_tool_switches (
  profile_id text NOT NULL,
  profile_version integer NOT NULL,
  tool_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, profile_version, tool_id)
);

CREATE TABLE IF NOT EXISTS system_memory (
  id uuid PRIMARY KEY,
  scope text NOT NULL DEFAULT 'system' CHECK (scope = 'system'),
  key text NOT NULL,
  content jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope, key)
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  user_id uuid NULL,
  kind text NOT NULL CHECK (
    kind IN (
      'add_item', 'complete_item', 'storage_advice', 'find.parse', 'find.answer',
      'web.search', 'model.author', 'model.review', 'system.memory'
    )
  ),
  provider text NOT NULL,
  model text NOT NULL,
  call_version text NOT NULL,
  input_tokens integer NULL CHECK (input_tokens >= 0),
  output_tokens integer NULL CHECK (output_tokens >= 0),
  image_count integer NOT NULL DEFAULT 0 CHECK (image_count >= 0),
  audio_ms integer NULL CHECK (audio_ms >= 0),
  estimated_cost_micros integer NULL CHECK (estimated_cost_micros >= 0),
  latency_ms integer NULL CHECK (latency_ms >= 0),
  status text NOT NULL CHECK (status IN ('ok', 'error', 'rate_limited', 'disabled', 'blocked')),
  cache_hit boolean NOT NULL DEFAULT false,
  run_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ai_usage_family_created ON ai_usage (family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_ai_usage_kind_created ON ai_usage (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_quotas (
  family_id uuid NOT NULL,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  kind text NOT NULL CHECK (
    kind IN (
      'add_item', 'complete_item', 'storage_advice', 'find.parse', 'find.answer',
      'web.search', 'model.author', 'model.review', 'system.memory'
    )
  ),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  limit_value integer NOT NULL CHECK (limit_value >= 0),
  PRIMARY KEY (family_id, period, kind)
);

CREATE TABLE IF NOT EXISTS ai_cache (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  capability text NOT NULL CHECK (
    capability IN (
      'add_item', 'complete_item', 'storage_advice', 'find.parse', 'find.answer',
      'web.search', 'model.author', 'model.review', 'system.memory'
    )
  ),
  cache_key text NOT NULL,
  request_hash bytea NOT NULL,
  response jsonb NOT NULL,
  hit_count integer NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_cache_key
  ON ai_cache (family_id, capability, cache_key) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS ix_ai_cache_expires ON ai_cache (expires_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  user_id uuid NULL,
  endpoint text NOT NULL,
  key text NOT NULL,
  request_hash bytea NOT NULL,
  status_code integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_idempotency_keys_scope
  ON idempotency_keys (family_id, user_id, endpoint, key) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS ix_idempotency_keys_expires ON idempotency_keys (expires_at);

CREATE TABLE IF NOT EXISTS reminders (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  type text NOT NULL
    CHECK (type IN ('low_stock', 'expiring', 'expired', 'inbox', 'borrow_due', 'seasonal')),
  target_type text NULL,
  target_id uuid NULL,
  rule jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NULL,
  last_run_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_reminders_scan ON reminders (next_run_at) WHERE enabled;

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  member_id uuid NULL,
  kind text NOT NULL
    CHECK (kind IN ('low_stock', 'expiring', 'expired', 'inbox', 'seasonal', 'system', 'borrow_due')),
  target_type text NULL,
  target_id uuid NULL,
  title text NOT NULL,
  body text NULL,
  state text NOT NULL DEFAULT 'unread' CHECK (state IN ('unread', 'read', 'dismissed', 'handled')),
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_dedupe
  ON notifications (family_id, member_id, dedupe_key) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS ix_notifications_inbox
  ON notifications (family_id, member_id, state, created_at DESC);

-- Web Push 首版不启用（ADR-147 边界），表结构先落库以稳定契约。
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NULL
);

CREATE TABLE IF NOT EXISTS export_jobs (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  format text NOT NULL DEFAULT 'json_zip' CHECK (format IN ('json_zip', 'csv')),
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'ready', 'failed', 'expired')),
  progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  file_id uuid NULL,
  row_count integer NULL CHECK (row_count >= 0),
  error jsonb NULL,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NULL,
  expires_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_export_jobs_family ON export_jobs (family_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  actor_user_id uuid NULL,
  session_id uuid NULL,
  action text NOT NULL,
  entity_type text NULL,
  entity_id uuid NULL,
  result text NOT NULL DEFAULT 'success' CHECK (result IN ('success', 'failure')),
  failure_code text NULL,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id text NULL,
  ip inet NULL,
  user_agent text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_audit_logs_family_created ON audit_logs (family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_audit_logs_actor_created ON audit_logs (actor_user_id, created_at DESC);
