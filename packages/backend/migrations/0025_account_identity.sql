-- 0025 账号身份与凭据可管理性（账号体系 0.8.2）。
--
-- 目的：
-- 1. `sessions` 记录登录方式、设备标签、step-up 时间与吊销原因，使账号页能展示“从哪来、何时验证”，
--    敏感操作（添加 Passkey/改密码）可要求 5 分钟内新鲜强验证；旧会话这些列为 NULL，不猜测。
-- 2. `passkeys` 支持软删除与用户可读标签：撤销保留审计行，列表/登录/排除凭据只取未撤销行；
--    历史 Passkey 默认 `created_via='registration'`。
-- 3. `auth_challenges` 扩展 `step_up`（Passkey 重验）与 `passkey_add`（登录后添加 Passkey）用途；
--    仍只保存挑战摘要，用途校验由服务层按行判定。
-- 4. `account_recovery_grants` 承载“仅 CLI 的运维 break-glass”：一次性 token 只存 SHA-256 摘要，
--    15 分钟 TTL、单次消费、记录签发者/原因/使用时间；不暴露管理 Web API。
--
-- 回滚：只新增列/表/索引与放宽 CHECK；旧应用镜像忽略新列即可启动。迁移本身 forward-only，
-- 不回滚已签发的审计与 grant，避免丢失安全证据。
--
-- 权威设计：docs/progress/account-system-design.md §5.1/§5.5/§6.2/§6.4。

-- ---------- 会话：登录方式与 step-up ----------
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS auth_method text NULL,
  ADD COLUMN IF NOT EXISTS step_up_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS step_up_method text NULL,
  ADD COLUMN IF NOT EXISTS device_label text NULL,
  ADD COLUMN IF NOT EXISTS revoked_reason text NULL;

CREATE INDEX IF NOT EXISTS ix_sessions_user_active
  ON sessions (user_id, created_at DESC)
  WHERE revoked_at IS NULL;

-- ---------- Passkey：软删除、用户可读标签与来源 ----------
ALTER TABLE passkeys
  ADD COLUMN IF NOT EXISTS label text NULL,
  ADD COLUMN IF NOT EXISTS created_via text NOT NULL DEFAULT 'registration',
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS ix_passkeys_user_active
  ON passkeys (user_id, created_at DESC)
  WHERE revoked_at IS NULL;

-- ---------- 挑战用途：step_up / passkey_add ----------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'auth_challenges'::regclass
       AND conname = 'ck_auth_challenges_purpose'
  ) THEN
    ALTER TABLE auth_challenges DROP CONSTRAINT ck_auth_challenges_purpose;
  END IF;
  ALTER TABLE auth_challenges
    ADD CONSTRAINT ck_auth_challenges_purpose
    CHECK (purpose IN ('register', 'login', 'recovery', 'device_approve', 'step_up', 'passkey_add'));
END $$;

-- ---------- 运维一次性恢复授权（break-glass） ----------
CREATE TABLE IF NOT EXISTS account_recovery_grants (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  issued_by text NOT NULL,
  reason text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_account_recovery_grants_user
  ON account_recovery_grants (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_account_recovery_grants_expires
  ON account_recovery_grants (expires_at)
  WHERE used_at IS NULL;
