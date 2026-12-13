/**
 * 通知清空路由契约测试（data-and-api §7.13）。
 *
 * 覆盖：`POST /notify/clear` 的成员鉴权标签、幂等成功状态 200、响应 DTO、事务作用域、
 * 服务入参（查看者作用域 + 审计上下文：操作者/会话/请求链路）。
 * 不启动数据库：会话解析器、UoW 与通知服务均为可控替身；真实 SQL 由服务单测与集成用例覆盖。
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import type { ApiDependencies } from '../deps.js';
import { FixedWindowRateLimiter } from '../plugins/rate-limit.js';
import { registerNotifyRoutes } from './notify.js';

/** 已认证 owner 会话。 */
const SESSION = {
  sessionId: 'session-1',
  userId: 'user-1',
  scope: { familyId: 'family-1', userId: 'user-1', memberId: 'member-1', role: 'owner' as const },
};

/**
 * 构造仅含 notify 路由所需依赖的 Fastify 实例。
 *
 * @returns app、清空命令替身与事务边界替身。
 */
function createTestApp(): {
  app: FastifyInstance;
  clearAll: ReturnType<typeof vi.fn>;
  run: ReturnType<typeof vi.fn>;
  tx: { readonly query: ReturnType<typeof vi.fn> };
} {
  const tx = { query: vi.fn() };
  const clearAll = vi.fn(async () => ({ deleted: 2 }));
  const run = vi.fn(
    async (
      _scope: unknown,
      _options: unknown,
      work: (executor: unknown) => Promise<unknown>,
    ) => work(tx),
  );
  const deps = {
    uow: { run, runSystem: vi.fn(), pool: { query: vi.fn() } },
    notify: { notifications: { clearAll } },
    sessionResolver: { resolve: vi.fn(async () => SESSION) },
    rateLimiter: new FixedWindowRateLimiter(() => 0),
    clock: () => new Date('2026-11-30T00:00:00Z'),
    pool: { query: vi.fn() },
  } as unknown as ApiDependencies;

  const app = Fastify();
  app.decorate('deps', deps);
  registerNotifyRoutes(app);
  return { app, clearAll, run, tx };
}

describe('POST /notify/clear', () => {
  it('成员清空返回 200 与删除数，事务内以当前会话作用域调用服务并写审计上下文', async () => {
    const { app, clearAll, run, tx } = createTestApp();

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/notify/clear',
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ deleted: 2 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toEqual(SESSION.scope);
    expect(run.mock.calls[0]?.[1]).toEqual({ requestId: expect.any(String) });
    expect(clearAll).toHaveBeenCalledTimes(1);
    expect(clearAll).toHaveBeenCalledWith(tx, {
      familyId: 'family-1',
      memberId: 'member-1',
      userId: 'user-1',
    }, {
      actorUserId: 'user-1',
      sessionId: 'session-1',
      requestId: expect.any(String),
    });
  });

  it('缺省 body 与显式 {} 等价（EmptyRequest 归一），成功状态固定 200', async () => {
    const { app, clearAll } = createTestApp();

    const implicit = await app.inject({ method: 'POST', url: '/api/v1/notify/clear' });
    expect(implicit.statusCode).toBe(200);
    expect(implicit.json()).toEqual({ deleted: 2 });
    // 重复清空：服务返回 deleted=0 时路由仍为成功响应。
    clearAll.mockResolvedValueOnce({ deleted: 0 });
    const repeated = await app.inject({
      method: 'POST',
      url: '/api/v1/notify/clear',
      payload: {},
    });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual({ deleted: 0 });
  });
});
