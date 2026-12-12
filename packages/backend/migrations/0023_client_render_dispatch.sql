-- 0023 客户端优先渲染 P0：任务 IR 载荷、任务种类、客户端会话/可见性/串行状态与版本清单。
--
-- 背景：客户端优先渲染的 P0 闭环要求「只下发 IR、不下发 Source」：
-- 作者自检发生在候选 revision 落库之前，因此任务不能依赖 `clay_model_revisions` 读取 IR；
-- 任务行必须自带 IR 与期望版本，客户端领取时直接消费。
--
-- 状态机沿用 0018：
--   queued → claimed（单客户端串行）→ validated（唯一终态）/ server_fallback / canceled；
--   租约/截止到期由 sweeper 重排或转服务端兜底；兜底时取消客户端在途任务，避免重复渲染。
--
-- 兼容约定：IF NOT EXISTS / 可重复执行；不写 BEGIN/COMMIT（迁移运行器包裹事务）。

-- ① 客户端：会话绑定、前台可见性、忙碌标记、版本清单与显式租约到期。
ALTER TABLE clay_render_clients
  ADD COLUMN IF NOT EXISTS session_id text,
  ADD COLUMN IF NOT EXISTS visible boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS busy boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS version_manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;

UPDATE clay_render_clients
   SET lease_expires_at = expires_at
 WHERE lease_expires_at IS NULL;

ALTER TABLE clay_render_clients
  ALTER COLUMN lease_expires_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS ix_clay_render_clients_session
  ON clay_render_clients (session_id) WHERE session_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clay_render_clients_session_id_length') THEN
    ALTER TABLE clay_render_clients
      ADD CONSTRAINT clay_render_clients_session_id_length
      CHECK (session_id IS NULL OR char_length(session_id) BETWEEN 8 AND 120) NOT VALID;
  END IF;
END $$;

-- ② 任务：作者自检可无 revision；IR/种类/期望版本随任务下发。
ALTER TABLE clay_render_tasks
  DROP CONSTRAINT IF EXISTS clay_render_tasks_model_id_revision_fkey;

ALTER TABLE clay_render_tasks
  ALTER COLUMN revision DROP NOT NULL;

ALTER TABLE clay_render_tasks
  ADD COLUMN IF NOT EXISTS run_id uuid REFERENCES runs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS kind text,
  ADD COLUMN IF NOT EXISTS ir jsonb,
  ADD COLUMN IF NOT EXISTS expected jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS rendered_by text,
  ADD COLUMN IF NOT EXISTS fallback_reason text;

UPDATE clay_render_tasks
   SET kind = CASE WHEN purpose = 'authoring_preview' THEN 'author-check' ELSE 'final-five' END
 WHERE kind IS NULL;

ALTER TABLE clay_render_tasks
  ALTER COLUMN kind SET DEFAULT 'final-five',
  ALTER COLUMN kind SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clay_render_tasks_kind_check') THEN
    ALTER TABLE clay_render_tasks
      ADD CONSTRAINT clay_render_tasks_kind_check
      CHECK (kind IN ('author-check', 'final-five', 'preview')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clay_render_tasks_rendered_by_check') THEN
    ALTER TABLE clay_render_tasks
      ADD CONSTRAINT clay_render_tasks_rendered_by_check
      CHECK (rendered_by IS NULL OR rendered_by IN ('client', 'server')) NOT VALID;
  END IF;
END $$;

-- 作者自检任务在 revision 落库前创建：按 run + IR 哈希 + 种类幂等（同一 Run 重复调用复用任务）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_clay_render_tasks_authoring_active
  ON clay_render_tasks (run_id, ir_hash, kind)
  WHERE state IN ('queued', 'claimed', 'server_fallback')
    AND run_id IS NOT NULL
    AND kind = 'author-check';

CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_run
  ON clay_render_tasks (run_id) WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_kind_state
  ON clay_render_tasks (kind, state, created_at);

-- ③ 既有 queued/claimed 任务的兜底原因可空；最终五视图任务保留 revision 外键校验由应用层完成。
COMMENT ON COLUMN clay_render_tasks.ir IS '任务 IR 快照（只下发 IR，不下发 Source；authoring 无 revision 时必需）';
COMMENT ON COLUMN clay_render_tasks.expected IS '期望视图/尺寸/格式/版本身份（客户端领取时校验）';
COMMENT ON COLUMN clay_render_tasks.kind IS 'author-check=作者自检, final-five=最终五视图, preview=预览';
COMMENT ON COLUMN clay_render_clients.lease_expires_at IS '在线租约到期；与 expires_at 同步维护';
