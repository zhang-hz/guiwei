/**
 * `account` 运维命令：账号 break-glass 一次性恢复授权（仅离线 CLI）。
 *
 * 职责：
 * - `account grant --login-id <id> --reason <text> --yes` 生成一次性 token（只在终端输出一次）；
 * - `account rename --login-id <旧> --new-login-id <新> --reason <text> --yes` 运维修正用户名。
 * 真实逻辑在认证服务；数据库只保存摘要与审计。
 *
 * 边界：不查询/展示账号密码、Passkey 或恢复码；不提供 Web 管理台；没有 `--yes` 不签发；
 * 不输出数据库连接串。token 过期/被再次签发自动失效，无需回滚 schema。
 *
 * 依赖方向：`@guiwei/backend` 的配置/UoW/AuthService；被 `main.ts` 分派；不反向依赖其他命令。
 */

import {
  AuthService,
  createUnitOfWork,
  type WebAuthnPort,
} from '@guiwei/backend';

import { withCliContext, type GlobalOptions } from '../context.js';
import { CliUsageError, writeError, writeLine } from '../output.js';

/** issue 仅使用认证服务的签发方法；WebAuthn 端口在此命令中不可用（fail-closed）。 */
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

/**
 * 解析必填 flag。
 *
 * @param flags 命令 flags。
 * @param name flag 名（不含 `--`）。
 * @returns 去空白后的值。
 * @throws {@link CliUsageError} 缺失/空值时抛出。
 */
function requiredFlag(flags: Readonly<Record<string, string>>, name: string): string {
  const value = flags[name]?.trim();
  if (value === undefined || value.length === 0) {
    throw new CliUsageError(`account grant 需要 --${name}`);
  }
  return value;
}

/**
 * 执行 `account` 命令。
 *
 * @param options 全局选项（operator 必填）。
 * @param subcommand 子命令；当前支持 `grant`。
 * @param flags 业务参数。
 * @returns 进程退出码。
 * @throws {@link CliUsageError} 参数不合法。
 */
export async function runAccountCommand(
  options: GlobalOptions,
  subcommand: string | undefined,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  if (subcommand !== 'grant' && subcommand !== 'rename') {
    throw new CliUsageError(`account 子命令只接受 grant/rename，收到「${subcommand ?? ''}」`);
  }
  const loginId = requiredFlag(flags, 'login-id');
  const reason = requiredFlag(flags, 'reason');
  if (reason.length < 8) {
    throw new CliUsageError('--reason 至少 8 个字符，说明离线核实身份的依据');
  }
  if (flags['yes'] !== 'true' && flags['yes'] !== '1') {
    throw new CliUsageError(
      '签发 break-glass 恢复令牌需要显式确认：追加 --yes（确认已离线核实账号持有人身份）',
    );
  }
  const newLoginId =
    subcommand === 'rename' ? requiredFlag(flags, 'new-login-id') : undefined;
  const ttlMinutes =
    flags['ttl-minutes'] === undefined ? undefined : Number.parseInt(flags['ttl-minutes'], 10);
  if (ttlMinutes !== undefined && (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 60)) {
    throw new CliUsageError('--ttl-minutes 只接受 1–60 的整数');
  }

  return withCliContext(options, async (context) => {
    const uow = createUnitOfWork({ pool: context.pool });
    const auth = new AuthService({
      uow,
      config: context.config,
      webAuthn: unavailableWebAuthn,
    });
    try {
      if (subcommand === 'rename') {
        const renamed = await auth.opsRenameLoginId({
          loginId,
          newLoginId: newLoginId!,
          operator: context.operatorId,
          reason,
        });
        writeLine(`用户名已修正：${renamed.previousLoginId} -> ${renamed.loginId}`);
        writeLine('已写审计；旧用户名立即不可登录，已有 Passkey 的展示名可能保留旧值。');
        return 0;
      }
      const result = await auth.issueOpsRecoveryGrant({
        loginId,
        issuedBy: context.operatorId,
        reason,
        ...(ttlMinutes === undefined ? {} : { ttlMinutes }),
      });
      writeLine('账号恢复令牌（只显示一次，请通过安全渠道交给账号持有人）：');
      writeLine(result.token);
      writeLine(
        `账号：${result.loginId}  过期：${result.expiresAt}  使用方式：登录页恢复入口或 POST /auth/recovery/ops/consume`,
      );
      writeLine('兑换后：该账号全部旧会话被吊销，需要设置新密码（可选新 Passkey）。');
    } catch (error) {
      writeError(`执行失败：${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    return 0;
  });
}
