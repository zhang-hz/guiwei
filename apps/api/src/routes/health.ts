import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';

import { checkDatabaseHealth, getMigrationStatus } from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { ApiDependencies } from '../deps.js';

/**
 * 健康检查路由（§11.3）。
 *
 * 职责：
 * - `/healthz`：进程存活，不检查依赖，恒 200 文本 `ok`（供容器 liveness 探针）；
 * - `/readyz`：就绪检查——PG 可连接、迁移版本匹配（含条件迁移开关）、`MEDIA_ROOT` 可写、
 *   `jobs` 表可读；任一失败返回 503 并给出可操作原因（供 Caddy/编排 readiness 探针）。
 *
 * 边界：两个端点均为公开端点（§6.6 `公开`），不返回堆栈、连接串或内部路径细节；
 * 健康检查不触发迁移（迁移只由 CLI 执行）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §11.3。
 */

/** 就绪检查结果。 */
interface ReadinessResult {
  readonly ok: boolean;
  readonly reasons: readonly string[];
}

/**
 * 执行就绪检查（API 启动与 `/readyz` 共用）。
 *
 * @param deps API 依赖。
 * @returns 检查结果；失败时 reasons 为可读原因列表。
 */
export async function checkReadiness(deps: ApiDependencies): Promise<ReadinessResult> {
  const reasons: string[] = [];

  const health = await checkDatabaseHealth(deps.pool);
  if (!health.ok) {
    reasons.push(`数据库不可用（${health.errorCode ?? 'DATABASE_UNREACHABLE'}）`);
  }

  try {
    const status = await getMigrationStatus(deps.pool, {
      embeddingEnabled: deps.config.search.embeddingEnabled,
    });
    if (!status.ok) {
      reasons.push(
        status.issues.length > 0
          ? `迁移状态异常：${status.issues.join('；')}`
          : `存在待执行迁移（pending=${status.pending.length}）`,
      );
    }
  } catch (error) {
    reasons.push(`迁移状态读取失败：${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    await access(deps.config.media.root, fsConstants.W_OK);
  } catch {
    reasons.push(`MEDIA_ROOT 不可写：${deps.config.media.root}`);
  }

  try {
    await deps.pool.query('SELECT 1 FROM jobs LIMIT 1');
  } catch {
    reasons.push('jobs 表不可读');
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * 注册健康检查路由（不带 `/api/v1` 前缀，供基础设施探针使用）。
 *
 * @param app Fastify 实例。
 */
export function registerHealthRoutes(app: FastifyInstance): void {
  app.get('/healthz', async (_request, reply) => {
    reply.type('text/plain; charset=utf-8').send('ok');
  });

  app.get('/readyz', async (_request, reply) => {
    const result = await checkReadiness(app.deps);
    if (!result.ok) {
      app.deps.logger.warn({ reasons: result.reasons }, 'readiness 检查未通过');
      reply
        .code(503)
        .type('text/plain; charset=utf-8')
        .send(`not ready: ${result.reasons.join('; ')}`);
      return;
    }
    reply.type('text/plain; charset=utf-8').send('ok');
  });
}
