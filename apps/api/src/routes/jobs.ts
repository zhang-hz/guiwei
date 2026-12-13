import { Id } from '@guiwei/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { HttpError } from '../plugins/errors.js';
import { streamJobEventsResponse } from '../plugins/sse.js';
import { defineRoute } from '../plugins/validation.js';

/**
 * 任务路由（data-and-api §7.14）。
 *
 * 职责：
 * - `GET /jobs/:id`：读取任务状态与结果（本家庭成员可见；跨家庭统一 404）；
 * - `GET /jobs/:id/events`：SSE 进度流，支持 `Last-Event-ID` 断线续传；
 * - `POST /jobs/:id/cancel`：取消任务——排队期直接取消，运行期登记取消请求后返回最新状态；
 *   终态返回 409 `JOB_NOT_CANCELABLE`。
 *
 * 边界：路由只调用 `packages/backend` 的 JobsService；不写 SQL、不组装业务结果；
 * 响应 DTO 形状对应 data-and-api §7.14（共享 jobs schema 尚未落地，落地后替换本地映射）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.9、§7.14。
 */

/** 任务 ID 路径参数。 */
const JobIdParams = z.strictObject({ id: Id });

/**
 * 注册任务路由。
 *
 * @param app Fastify 实例。
 */
export function registerJobRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/jobs/:id',
    operation: 'jobs.get',
    auth: 'member',
    params: JobIdParams,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const params = input.params as { id: string };
      const job = await deps.jobs.getJobDto(params.id, session?.scope?.familyId ?? null);
      if (job === null) {
        throw new HttpError('NOT_FOUND', '任务不存在或不属于当前家庭');
      }
      return { job };
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/jobs/:id/cancel',
    operation: 'jobs.cancel',
    auth: 'editor',
    params: JobIdParams,
    successStatus: 200,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const params = input.params as { id: string };
      const result = await deps.jobs.cancel(params.id, session?.scope?.familyId ?? '');
      return { job: result.job };
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/jobs/:id/events',
    operation: 'jobs.events',
    auth: 'member',
    params: JobIdParams,
    handler: async (context) => {
      const params = context.input.params as { id: string };
      const familyId = context.session?.scope?.familyId ?? null;
      const job = await context.deps.jobs.getJobDto(params.id, familyId);
      if (job === null) {
        throw new HttpError('NOT_FOUND', '任务不存在或不属于当前家庭');
      }
      await streamJobEventsResponse(
        context.app,
        context.request,
        context.reply,
        params.id,
        familyId ?? '',
      );
      return undefined;
    },
  });
}
