-- 0020 认证限流与临时锁定状态（authFamily 模块拥有）。
--
-- 目的：密码登录、Passkey 认证与恢复码入口的失败计数、临时锁定与冷却恢复必须跨实例一致，
-- 因此状态落 PostgreSQL 而不是进程内存。表只保存键摘要与计数，不保存登录标识、密码、
-- 恢复码或 IP 明文；审计另写 `audit_logs`，引用本表时不回显敏感值。
--
-- 维度：
-- - `account`：账号键（用户 id 或未知登录标识的规范化摘要）；
-- - `ip`：来源 IP 键；
-- - `account_ip`：账号 + 来源 IP 键，用于阻止单一来源持续爆破同一账号。
--
-- 不变量：
-- - 主键 `(scope, key_hash)` 保证同一键只有一个计数行；所有写入在 UoW 系统事务内串行；
-- - `window_expires_at` 是固定窗口终点；窗口过期后失败计数与退避级别重置；
-- - `locked_until` 只由服务层写；锁定到期即自动恢复，不需要管理员介入；
-- - `account_ip` 行保存 `account_hash` 以支持账号维度的来源 IP 去重计数。
--
-- 回滚：本表只服务于认证限流；回滚应用前可 `DROP TABLE IF EXISTS auth_login_attempts;`，
-- 丢失的只是临时计数，不影响业务数据；不回滚已提交迁移文件。

CREATE TABLE IF NOT EXISTS auth_login_attempts (
  scope text NOT NULL CHECK (scope IN ('account', 'ip', 'account_ip')),
  key_hash bytea NOT NULL,
  account_hash bytea NULL,
  ip_hash bytea NULL,
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  window_expires_at timestamptz NOT NULL,
  locked_until timestamptz NULL,
  lock_level integer NOT NULL DEFAULT 0 CHECK (lock_level >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key_hash),
  CHECK (
    (scope = 'account' AND account_hash IS NOT NULL AND ip_hash IS NULL)
    OR (scope = 'ip' AND ip_hash IS NOT NULL AND account_hash IS NULL)
    OR (scope = 'account_ip' AND account_hash IS NOT NULL AND ip_hash IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS ix_auth_login_attempts_window
  ON auth_login_attempts (window_expires_at);
CREATE INDEX IF NOT EXISTS ix_auth_login_attempts_account_sources
  ON auth_login_attempts (account_hash, window_expires_at)
  WHERE scope = 'account_ip';
