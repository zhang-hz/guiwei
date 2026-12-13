import { describe, expect, it } from 'vitest';

import type { Config } from '../../config.js';
import type { SystemTx, UnitOfWork } from '../../db/uow.js';
import { AuthService } from './auth-service.js';
import { challengeFromId } from './types.js';
import { createSimpleWebAuthnPort } from './web-authn.js';

/**
 * 四条 begin 路径的挑战编码回归（ci profile，假数据库 + 真实 WebAuthn 端口）。
 *
 * 覆盖 bootstrap 注册、受邀注册、恢复码重注册与 Passkey 登录。四条路径都必须：
 * `options.challenge === challengeFromId(challengeId)`，即浏览器拿到的值与 finish 期望值一致。
 *
 * 边界：不打开真实数据库/网络；只验证服务层到 `@simplewebauthn/server` 的编码边界，
 * 数据库事务/并发语义由 db profile 的集成测试覆盖。
 */

const NOW = new Date('2026-11-22T00:00:00.000Z');
const META = { requestId: 'test-begin', ip: '127.0.0.1' } as const;

/** 测试配置：只包含 begin 路径读取的字段。 */
function createConfig(): Config {
  return {
    publicOrigin: 'https://ab.invalid',
    session: { ttlDays: 30, absoluteDays: 90, cookieSecure: true },
    authSecurity: {
      throttleWindowSeconds: 900,
      lockBaseSeconds: 30,
      lockMaxSeconds: 900,
      ipFailureLimit: 20,
      pairFailureLimit: 5,
      accountFailureLimit: 10,
      accountDistinctIpMin: 2,
    },
  } as unknown as Config;
}

/** 行数据（只填被服务层读取的字段）。 */
const USER_ROW = {
  id: 'user-owner',
  login_id: 'owner',
  display_name: 'Owner',
  timezone: 'Asia/Shanghai',
  status: 'active',
};

/** 查询路由器：按 SQL 片段返回确定行，其余按空结果/插入成功处理。 */
async function routeQuery(sql: string): Promise<{
  rows: Record<string, unknown>[];
  rowCount: number;
}> {
  if (sql.includes('count(*)::text AS count FROM families')) {
    return { rows: [{ count: '0' }], rowCount: 1 };
  }
  if (sql.includes('FROM invitations')) {
    return {
      rows: [
        {
          id: 'invite-1',
          family_id: 'family-1',
          token_prefix: 'invite',
          role: 'editor',
          created_by: 'user-owner',
          expires_at: new Date(NOW.getTime() + 86_400_000),
          max_uses: 1,
          used_count: 0,
          revoked_at: null,
          created_at: NOW,
          family_name: '林家',
          inviter_name: 'Owner',
        },
      ],
      rowCount: 1,
    };
  }
  if (sql.includes('webauthn_user_handle')) {
    return { rows: [{ webauthn_user_handle: Buffer.alloc(16, 7) }], rowCount: 1 };
  }
  if (sql.includes('FROM users')) {
    return { rows: [USER_ROW], rowCount: 1 };
  }
  if (sql.includes('FROM recovery_codes')) {
    return { rows: [{ id: 'recovery-code-1' }], rowCount: 1 };
  }
  if (sql.includes('FROM passkeys')) {
    return { rows: [], rowCount: 0 };
  }
  return { rows: [], rowCount: 0 };
}

/** 只实现 begin 路径需要的系统事务与连接池。 */
function createFakeUow(): UnitOfWork {
  const query = routeQuery;
  const uow = {
    pool: { query },
    async runSystem<T>(
      _options: { requestId: string },
      work: (tx: SystemTx) => Promise<T>,
    ): Promise<T> {
      const tx = {
        requestId: 'test-begin',
        query,
        onCommit: () => undefined,
        scope: null,
        uow,
      } as unknown as SystemTx;
      return work(tx);
    },
  } as unknown as UnitOfWork;
  return uow;
}

/** 创建使用真实 WebAuthn 端口的认证服务。 */
function createService(): AuthService {
  return new AuthService({
    uow: createFakeUow(),
    config: createConfig(),
    webAuthn: createSimpleWebAuthnPort(),
    clock: () => NOW,
  });
}

/** 断言 begin 结果挑战与挑战 id 派生值一致。 */
function expectChallengeEcho(result: {
  challengeId: string;
  options: Record<string, unknown>;
}): void {
  expect(result.options.challenge).toBe(challengeFromId(result.challengeId));
}

describe('四条 begin 路径的挑战编码', () => {
  it('bootstrap 注册：options.challenge 等于 challengeFromId', async () => {
    const service = createService();
    const result = await service.beginRegistration({ displayName: 'Owner' });
    expect(result.bootstrap).toBe(true);
    expectChallengeEcho(result);
  });

  it('受邀注册：options.challenge 等于 challengeFromId', async () => {
    const service = createService();
    const result = await service.beginRegistration({ inviteToken: 'invite-token-123456' });
    expect(result.bootstrap).toBe(false);
    expectChallengeEcho(result);
  });

  it('恢复码重注册：options.challenge 等于 challengeFromId', async () => {
    const service = createService();
    const result = await service.beginRecoveryPasskey(
      { loginId: 'owner', recoveryCode: 'ABCD-EFGH' },
      META,
    );
    expectChallengeEcho(result);
  });

  it('Passkey 登录（指定登录标识）：options.challenge 等于 challengeFromId', async () => {
    const service = createService();
    const result = await service.beginPasskeyLogin({ loginId: 'owner' }, META);
    expectChallengeEcho(result);
  });

  it('Passkey 登录（发现式）：options.challenge 等于 challengeFromId', async () => {
    const service = createService();
    const result = await service.beginPasskeyLogin({}, META);
    expectChallengeEcho(result);
  });
});
