import { afterEach, describe, expect, it } from 'vitest';

import { createFamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { collectSseEvents, openSseStream } from '../../../../tests/helpers/sse-test';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 任务 SSE 集成测试（L3 传输层）：`text/event-stream` 事件格式、终态关闭、
 * `Last-Event-ID` 断线续传与实时进度推送。
 *
 * 使用 qa 的 `tests/helpers/sse-test.ts`（增量解析器 + 真实 fetch 流）与真实 HTTP 监听端口；
 * 测试串行执行，连接在 finally 中关闭。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建并登记上下文（afterEach 统一关闭）。 */
async function createContext(
  ...args: Parameters<typeof createApiTestContext>
): Promise<ApiTestContext> {
  const context = await createApiTestContext(...args);
  contexts.push(context);
  return context;
}

/** 创建家庭任务并推进到终态（starting → scanning → done 三个事件）。 */
async function seedCompletedJob(context: ApiTestContext): Promise<string> {
  const row = await context.uow.runSystem({ requestId: 'sse-seed' }, (tx) =>
    context.jobs.enqueue(tx, {
      type: 'ops.cleanup',
      payload: { targets: [] },
      familyId: context.family.familyId,
    }),
  );
  await context.jobs.claim();
  await context.jobs.progress(row.id, { stage: 'scanning', progress: 50, message: '扫描中' });
  await context.jobs.complete(row.id, { result: { cleaned: 1 } });
  return row.id;
}

/** 解析 SSE 事件 data JSON。 */
function parseEventData(event: { data: string }): Record<string, unknown> {
  return JSON.parse(event.data) as Record<string, unknown>;
}

describe('任务 SSE 流', () => {
  it('终态任务回放全部事件并关闭连接：event/id/data 符合 §6.9', async () => {
    const context = await createContext();
    const jobId = await seedCompletedJob(context);
    const baseUrl = await context.listen();

    const events = await collectSseEvents(`${baseUrl}/api/v1/jobs/${jobId}/events`, {
      count: 3,
      maxWaitMs: 10_000,
    });

    expect(events.map((event) => event.event)).toEqual(['progress', 'progress', 'done']);
    expect(events.map((event) => event.id)).toEqual(['1', '2', '3']);
    expect(parseEventData(events[0] as { data: string })).toMatchObject({
      jobId,
      status: 'running',
      stage: 'starting',
      progress: 0,
    });
    const doneData = parseEventData(events[2] as { data: string });
    expect(doneData.status).toBe('done');
    expect(doneData.result).toEqual({ cleaned: 1 });
  }, 30_000);

  it('Last-Event-ID 从指定 seq 之后续传，不重复已收到事件', async () => {
    const context = await createContext();
    const jobId = await seedCompletedJob(context);
    const baseUrl = await context.listen();

    const events = await collectSseEvents(`${baseUrl}/api/v1/jobs/${jobId}/events`, {
      count: 2,
      lastEventId: '1',
      maxWaitMs: 10_000,
    });

    expect(events.map((event) => event.id)).toEqual(['2', '3']);
    expect(events.map((event) => event.event)).toEqual(['progress', 'done']);
  }, 30_000);

  it('运行中任务实时推送新进度并在终态后结束流', async () => {
    const context = await createContext();
    const enqueued = await context.uow.runSystem({ requestId: 'sse-live' }, (tx) =>
      context.jobs.enqueue(tx, {
        type: 'ops.cleanup',
        payload: {},
        familyId: context.family.familyId,
      }),
    );
    await context.jobs.claim();
    const baseUrl = await context.listen();
    const connection = await openSseStream(`${baseUrl}/api/v1/jobs/${enqueued.id}/events`, {
      eventTimeoutMs: 10_000,
    });

    try {
      const firstEvent = await connection.events.next();
      expect(firstEvent.done).toBe(false);
      expect(firstEvent.value?.id).toBe('1');

      await context.jobs.progress(enqueued.id, { stage: 'scanning', progress: 60, message: '扫描中' });
      const secondEvent = await connection.events.next();
      expect(secondEvent.value?.id).toBe('2');
      expect(parseEventData(secondEvent.value as { data: string }).stage).toBe('scanning');

      await context.jobs.complete(enqueued.id, { result: { cleaned: 2 } });
      const terminalEvent = await connection.events.next();
      expect(terminalEvent.value?.event).toBe('done');
      expect(parseEventData(terminalEvent.value as { data: string }).status).toBe('done');

      const streamEnd = await connection.events.next();
      expect(streamEnd.done).toBe(true);
    } finally {
      await connection.close();
    }
  }, 30_000);

  it('不存在的任务返回 404（不建立事件流）', async () => {
    const context = await createContext();
    const baseUrl = await context.listen();

    await expect(
      collectSseEvents(`${baseUrl}/api/v1/jobs/${crypto.randomUUID()}/events`, { count: 1 }),
    ).rejects.toThrow(/404/);
  }, 30_000);

  it('跨家庭任务返回 404（不泄露存在性）', async () => {
    const context = await createContext();
    const otherFamily = await createFamilyFixture(context.pool);
    const otherJob = await context.uow.runSystem({ requestId: 'sse-cross-family' }, (tx) =>
      context.jobs.enqueue(tx, {
        type: 'ops.cleanup',
        payload: {},
        familyId: otherFamily.familyId,
      }),
    );
    const baseUrl = await context.listen();

    await expect(
      collectSseEvents(`${baseUrl}/api/v1/jobs/${otherJob.id}/events`, { count: 1 }),
    ).rejects.toThrow(/404/);
  }, 30_000);
});
