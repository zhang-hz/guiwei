#!/usr/bin/env node
/**
 * 账号 break-glass 一次性恢复令牌签发（API 容器内 CLI）。
 *
 * 职责：
 * - `grant`：签发一次性恢复令牌，token 明文只打印到当前终端（一次）；
 * - `rename`：运维修正用户名（用户自助不可修改），写审计。
 * 两者都加载部署配置并调用认证服务；不提供 Web 管理 API。
 *
 * 边界：不提供 Web 管理 API；不重置成员密码；不打印数据库连接串；token 只存摘要；
 * 仅应由宿主 root 通过受控 `ops account` 入口在 API 容器内执行。
 *
 * 退出码：0 成功；1 运行失败；2 用法错误。
 */

import {
  AuthService,
  createPool,
  createUnitOfWork,
  loadConfig,
  type WebAuthnPort,
} from '@guiwei/backend';

/** issue 只使用认证服务签发方法；WebAuthn 在此命令中不可用（fail-closed）。 */
const unavailableWebAuthn: WebAuthnPort = {
  async createRegistrationOptions() {
    throw new Error('account grant 不执行 WebAuthn');
  },
  async verifyRegistration() {
    throw new Error('account grant 不执行 WebAuthn');
  },
  async createAuthenticationOptions() {
    throw new Error('account grant 不执行 WebAuthn');
  },
  async verifyAuthentication() {
    throw new Error('account grant 不执行 WebAuthn');
  },
};

/** 用法错误。 */
class UsageError extends Error {}

/** 打印用法。 */
function usage(): void {
  process.stderr.write(
    '用法：\n' +
      '  account grant --login-id <用户名> --reason <原因> --operator <操作者> [--ttl-minutes 15]\n' +
      '  account rename --login-id <旧用户名> --new-login-id <新用户名> --reason <原因> --operator <操作者>\n',
  );
}

/** 读取 flag 值。 */
function flag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  return value === undefined || value.startsWith('--') ? undefined : value;
}

/**
 * 执行命令。
 *
 * @returns 退出码。
 */
async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const action = argv[0];
  if (action !== 'grant' && action !== 'rename') {
    throw new UsageError('只支持 grant/rename 子命令');
  }
  const loginId = flag(argv, '--login-id')?.trim();
  const reason = flag(argv, '--reason')?.trim();
  const operator = flag(argv, '--operator')?.trim();
  if (loginId === undefined || loginId.length === 0) throw new UsageError('缺少 --login-id');
  if (operator === undefined || operator.length === 0) throw new UsageError('缺少 --operator');
  if (reason === undefined || reason.length < 8) throw new UsageError('--reason 至少 8 个字符');
  const newLoginId = flag(argv, '--new-login-id')?.trim();
  if (action === 'rename' && (newLoginId === undefined || newLoginId.length === 0)) {
    throw new UsageError('缺少 --new-login-id');
  }
  const ttlRaw = flag(argv, '--ttl-minutes');
  const ttlMinutes = ttlRaw === undefined ? undefined : Number.parseInt(ttlRaw, 10);
  if (
    ttlMinutes !== undefined &&
    (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 60)
  ) {
    throw new UsageError('--ttl-minutes 只接受 1–60 的整数');
  }

  const config = loadConfig(process.env, 'cli');
  const pool = createPool(config.database, {
    applicationName: 'guiwei-account-cli',
    maxConnections: 1,
    connectionTimeoutMs: 5_000,
  });
  try {
    const uow = createUnitOfWork({ pool });
    const auth = new AuthService({ uow, config, webAuthn: unavailableWebAuthn });
    if (action === 'rename') {
      const renamed = await auth.opsRenameLoginId({
        loginId,
        newLoginId: newLoginId!,
        operator,
        reason,
      });
      process.stdout.write(`OK ${renamed.previousLoginId} -> ${renamed.loginId}\n`);
      process.stderr.write('用户名已修正并写入审计；旧用户名立即不可登录，已有 Passkey 的展示名可能保留旧值。\n');
      return 0;
    }
    const result = await auth.issueOpsRecoveryGrant({
      loginId,
      issuedBy: operator,
      reason,
      ...(ttlMinutes === undefined ? {} : { ttlMinutes }),
    });
    process.stdout.write(`${result.token}\n`);
    process.stderr.write(
      `账号=${result.loginId} 过期=${result.expiresAt} 操作者=${operator}\n` +
        '令牌只显示这一次；兑换后该账号旧会话全部吊销。\n',
    );
    return 0;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    if (error instanceof UsageError) {
      process.stderr.write(`用法错误：${error.message}\n`);
      usage();
      process.exitCode = 2;
      return;
    }
    process.stderr.write(`签发失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
