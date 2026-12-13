/**
 * `notify.reminder.scan` Worker handler 单元测试（P0 G-08 回归）。
 *
 * 背景：扫描任务是系统任务（family_id=NULL），此前对每个到期家庭调用 `withFamilyTransaction`
 * 被 Worker 上下文拒绝（JOB_FAMILY_SCOPE_UNAVAILABLE），100% 死信、提醒不再产生。
 * 本测试锁定 handler 只使用系统家庭作用域入口逐家庭 fan-out，绝不调用家庭任务入口。
 *
 * 假上下文/假调度服务：不连接数据库、不启动 Worker。
 */
import type { JobHandlerContext, NotifyServices, WorkerSchedulerDefinition } from '@guiwei/backend';
import { describe, expect, it } from 'vitest';

import { createNotifySchedulers, createNotifyScanHandler } from './notify.js';

/** 记录家庭作用域调用的假上下文。 */
function fakeContext(): {
  readonly context: JobHandlerContext;
  readonly familyTxCalls: string[];
  readonly systemFamilyTxCalls: string[];
  readonly progress: string[];
} {
  const familyTxCalls: string[] = [];
  const systemFamilyTxCalls: string[] = [];
  const progress: string[] = [];
  const context = {
    job: {
      id: 'job-scan-1',
      type: 'notify.reminder.scan',
      payload: { slotKey: 'notify.reminder.scan:1' },
      familyId: null,
      attempts: 1,
      maxAttempts: 2,
      idempotencyKey: 'notify.reminder.scan:1',
    },
    signal: new AbortController().signal,
    async progress(input: { stage: string; message?: string }) {
      progress.push(input.stage);
    },
    async withTransaction<T>(work: (tx: never) => Promise<T>): Promise<T> {
      return work({} as never);
    },
    async withFamilyTransaction(): Promise<never> {
      familyTxCalls.push('unexpected');
      throw new Error('系统任务不得使用 withFamilyTransaction');
    },
    async withSystemFamilyTransaction<T>(familyId: string, work: (tx: never) => Promise<T>): Promise<T> {
      systemFamilyTxCalls.push(familyId);
      return work({} as never);
    },
    logger: { info() {}, warn() {}, error() {}, debug() {} } as never,
  } as unknown as JobHandlerContext;
  return { context, familyTxCalls, systemFamilyTxCalls, progress };
}

/** 假通知服务。 */
function fakeServices(families: readonly string[]): {
  readonly services: NotifyServices;
  readonly scanned: string[];
} {
  const scanned: string[] = [];
  const services = {
    scan: {
      async listDueFamilies() {
        return [...families];
      },
      async scanFamily(_tx: unknown, familyId: string) {
        scanned.push(familyId);
        return { familyId, created: 1, skipped: 0 };
      },
    },
  } as unknown as NotifyServices;
  return { services, scanned };
}

describe('createNotifyScanHandler', () => {
  it('系统任务经 withSystemFamilyTransaction 逐家庭扫描（不再 100% 死信）', async () => {
    const { services, scanned } = fakeServices(['family-a', 'family-b']);
    const handler = createNotifyScanHandler({ services });
    const harness = fakeContext();
    const result = await handler(harness.context);
    expect(harness.familyTxCalls).toEqual([]);
    expect(harness.systemFamilyTxCalls).toEqual(['family-a', 'family-b']);
    expect(scanned).toEqual(['family-a', 'family-b']);
    expect(result).toMatchObject({ result: { families: 2, created: 2, skipped: 0 } });
    expect(harness.progress).toContain('scanning');
  });

  it('无到期家庭时不打开任何家庭事务', async () => {
    const { services } = fakeServices([]);
    const handler = createNotifyScanHandler({ services });
    const harness = fakeContext();
    const result = await handler(harness.context);
    expect(harness.systemFamilyTxCalls).toEqual([]);
    expect(result).toMatchObject({ result: { families: 0, created: 0 } });
  });
});

describe('createNotifySchedulers', () => {
  it('定时器只入队系统任务（family_id 缺省）并使用时间片幂等键', async () => {
    const calls: Array<{ type: string; idempotencyKey?: string; familyId?: string | null }> = [];
    const jobs = {
      async enqueue(_tx: unknown, input: { type: string; idempotencyKey?: string; familyId?: string | null }) {
        calls.push(input);
        return {};
      },
    } as never;
    const uow = {
      async runSystem(_options: unknown, work: (tx: unknown) => Promise<unknown>) {
        return work({});
      },
    } as never;
    const schedulers: readonly WorkerSchedulerDefinition[] = createNotifySchedulers({
      jobs: jobs as never,
      uow: uow as never,
    });
    const scheduler = schedulers[0]!;
    expect(scheduler.id).toBe('notify.reminder.scan');
    await scheduler.enqueue({ slotKey: 'notify.reminder.scan:7', idempotencyKey: 'notify.reminder.scan:7' });
    expect(calls).toEqual([
      {
        type: 'notify.reminder.scan',
        payload: { slotKey: 'notify.reminder.scan:7' },
        idempotencyKey: 'notify.reminder.scan:7',
        maxAttempts: 2,
      },
    ]);
  });
});
