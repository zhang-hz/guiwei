-- 0024 手机扫码登录票据、WebAuthn 稳定 userHandle 与恢复码高强度哈希。
--
-- 目的：
-- 1. `auth_pair_requests` 承载“PC 显示二维码 → 手机已登录会话 UV step-up 批准 → PC 一次性兑换会话”
--    的一次性票据。票据状态机 pending/approved/denied/consumed/expired，TTL 5 分钟，单次消费；
--    设备码与二维码 secret 分离且只保存 SHA-256 摘要，任一单独泄露都不足以换取会话。
-- 2. `auth_challenges` 增加 `device_approve` 用途、`context_id`（绑定配对票据）与 `user_handle`
--    （注册 begin 时生成、finish 时持久化到 users，保证同一账号多个 Passkey 的 userHandle 稳定）。
-- 3. `recovery_codes` 支持 Argon2id 文本哈希：新码使用 `hash_kind='argon2id'` + `code_hash_text`；
--    历史 SHA-256 行保持 `hash_kind='sha256'` + `code_hash`，继续兼容校验，但未使用旧码设置过期策略，
--    用户轮换后只留下新码。
--
-- 回滚：本迁移只新增表/列/索引与放宽 NOT NULL；应用回滚时可保留列（向后兼容）。
-- 不删除票据表或恢复码列，避免丢失审计与兼容信息。
--
-- 权威设计：docs/architecture/backend/auth-and-security.md §5/§9；
-- docs/architecture/implementation/data-and-api.md §7.1。

-- ---------- 手机扫码配对票据 ----------
CREATE TABLE IF NOT EXISTS auth_pair_requests (
  id uuid PRIMARY KEY,
  device_code_hash bytea NOT NULL UNIQUE,
  qr_secret_hash bytea NOT NULL UNIQUE,
  user_code text NOT NULL CHECK (user_code ~ '^[A-Z2-9]{4}-[A-Z2-9]{4}$'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
  pc_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  session_id uuid NULL REFERENCES sessions(id) ON DELETE SET NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  approved_at timestamptz NULL,
  denied_at timestamptz NULL,
  consumed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (status = 'approved' AND approved_at IS NOT NULL AND denied_at IS NULL AND consumed_at IS NULL)
    OR (status = 'denied' AND denied_at IS NOT NULL AND approved_at IS NULL AND consumed_at IS NULL)
    OR (status = 'consumed' AND approved_at IS NOT NULL AND consumed_at IS NOT NULL)
    OR (status IN ('pending', 'expired') AND approved_at IS NULL AND denied_at IS NULL AND consumed_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS ix_auth_pair_requests_status_expires
  ON auth_pair_requests (status, expires_at);
CREATE INDEX IF NOT EXISTS ix_auth_pair_requests_expires
  ON auth_pair_requests (expires_at);
CREATE INDEX IF NOT EXISTS ix_auth_pair_requests_approved_by
  ON auth_pair_requests (approved_by, created_at DESC)
  WHERE approved_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_auth_pair_requests_session_id
  ON auth_pair_requests (session_id)
  WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_auth_pair_requests_pending_ip
  ON auth_pair_requests ((pc_context ->> 'ipHash'), created_at)
  WHERE status = 'pending';

-- ---------- WebAuthn 挑战：设备批准用途与绑定字段 ----------
ALTER TABLE auth_challenges
  ADD COLUMN IF NOT EXISTS context_id uuid NULL,
  ADD COLUMN IF NOT EXISTS user_handle bytea NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'auth_challenges'::regclass
       AND conname = 'auth_challenges_purpose_check'
  ) THEN
    ALTER TABLE auth_challenges DROP CONSTRAINT auth_challenges_purpose_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'auth_challenges'::regclass
       AND conname = 'ck_auth_challenges_purpose'
  ) THEN
    ALTER TABLE auth_challenges
      ADD CONSTRAINT ck_auth_challenges_purpose
      CHECK (purpose IN ('register', 'login', 'recovery', 'device_approve'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_auth_challenges_context
  ON auth_challenges (context_id)
  WHERE context_id IS NOT NULL;

-- ---------- 稳定 WebAuthn userHandle ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS webauthn_user_handle bytea NULL;

-- 历史用户没有 userHandle：迁移时生成一次随机 16 字节并持久化，之后同一账号所有新凭据复用它。
-- 这是随机生成而非从登录标识/用户 id 推导，保持对认证器的不可预测性。
UPDATE users
   SET webauthn_user_handle = uuid_send(gen_random_uuid())
 WHERE webauthn_user_handle IS NULL;

-- ---------- 恢复码：Argon2id 文本哈希与旧码过期策略 ----------
ALTER TABLE recovery_codes
  ADD COLUMN IF NOT EXISTS hash_kind text NOT NULL DEFAULT 'sha256',
  ADD COLUMN IF NOT EXISTS code_hash_text text NULL,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz NULL;

ALTER TABLE recovery_codes ALTER COLUMN code_hash DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'recovery_codes'::regclass
       AND conname = 'ck_recovery_codes_hash_kind'
  ) THEN
    ALTER TABLE recovery_codes
      ADD CONSTRAINT ck_recovery_codes_hash_kind
      CHECK (
        (hash_kind = 'sha256' AND code_hash IS NOT NULL AND code_hash_text IS NULL)
        OR (hash_kind = 'argon2id' AND code_hash IS NULL AND code_hash_text IS NOT NULL)
      );
  END IF;
END $$;

-- 旧码兼容但不再无限期有效：未使用的历史 SHA-256 码在迁移后 90 天过期；
-- 已使用旧码保留历史行不受影响；新 Argon2id 码不设过期时间。
UPDATE recovery_codes
   SET expires_at = created_at + interval '90 days'
 WHERE hash_kind = 'sha256'
   AND used_at IS NULL
   AND expires_at IS NULL;

CREATE INDEX IF NOT EXISTS ix_recovery_codes_user_unused
  ON recovery_codes (user_id)
  WHERE used_at IS NULL;
