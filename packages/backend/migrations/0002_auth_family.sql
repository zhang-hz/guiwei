-- 0002 身份、家庭、会话与偏好（authFamily 模块拥有的表）。
--
-- 初始迁移拆分规则（B-02）：0002–0008 只建表、CHECK、本表唯一约束与本表索引，
-- 不写任何跨表 REFERENCES；全部外键由 0009_foreign_keys.sql 统一添加。
-- 因此本文件中的 uuid 列只声明类型与可空性，不声明引用关系。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4.1。

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  login_id citext NOT NULL UNIQUE,
  email citext NULL,
  display_name text NOT NULL,
  avatar_file_id uuid NULL,
  locale text NOT NULL DEFAULT 'zh-CN',
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  last_login_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL
);

CREATE TABLE IF NOT EXISTS auth_challenges (
  id uuid PRIMARY KEY,
  challenge_hash bytea NOT NULL UNIQUE,
  purpose text NOT NULL CHECK (purpose IN ('register', 'login', 'recovery')),
  user_id uuid NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_auth_challenges_expires ON auth_challenges (expires_at);

CREATE TABLE IF NOT EXISTS passkeys (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  credential_id bytea NOT NULL UNIQUE,
  public_key bytea NOT NULL,
  counter bigint NOT NULL DEFAULT 0,
  transports text[] NOT NULL DEFAULT '{}',
  aaguid uuid NULL,
  device_name text NULL,
  backup_eligible boolean NOT NULL DEFAULT false,
  backup_state boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_passkeys_user ON passkeys (user_id);

CREATE TABLE IF NOT EXISTS password_credentials (
  user_id uuid PRIMARY KEY,
  password_hash text NOT NULL,
  params_version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  code_hash bytea NOT NULL,
  used_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);
CREATE INDEX IF NOT EXISTS ix_recovery_codes_user ON recovery_codes (user_id) WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS families (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  owner_user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_deletion', 'deleted')),
  deletion_scheduled_at timestamptz NULL,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL
);

CREATE TABLE IF NOT EXISTS family_members (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer', 'child')),
  ai_enabled boolean NOT NULL DEFAULT false,
  nickname text NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (family_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_family_members_user ON family_members (user_id);

CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  token_prefix text NOT NULL,
  role text NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
  used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_invitations_family ON invitations (family_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id uuid PRIMARY KEY,
  recent_searches jsonb NOT NULL DEFAULT '[]'::jsonb,
  notification_prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  active_family_id uuid NULL,
  user_agent text NULL,
  ip inet NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS ix_sessions_expires ON sessions (expires_at);
