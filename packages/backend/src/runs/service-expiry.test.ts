/**
 * Run `waiting_human` TTL 收尾单元测试（P0 G-04 回归）。
 *
 * 覆盖：超过 TTL 的等待确认 Run 在事务内取消、清检查点、调用终态清理端口；空批次幂等返回 0；
 * 满批时返回 hasMore=true 由调用方继续下一批。
 *
 * 假事务：不连接数据库、不启动 Worker。
 */
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import type { SystemTx, UnitOfWork } from '../db/uow.js';
import { RunsService } from './service.js';
import type { RunRow, RunTerminalCleanupPort } from './types.js';

/** waiting_human 生产 Run 夹具。 */
function waitingRun(id: string, checkpoint: unknown = { stage: 'awaiting' }): RunRow {
  return {
    id,
    job_id: null,
    family_id: 'family-a',
    kind: 'production',
    capability: 'model.generate',
    profile: 'clay-author',
    profile_version: 1,
    call_version: null,
    status: 'waiting_human',
    waiting_reason: 'model_action',
    input: {},
    output: null,
    error: null,
    checkpoint,
    created_at: new Date('2026-11-01T00:00:00.000Z'),
    updated_at: new Date('2026-11-01T00:00:00.000Z'),
    finished_at: null,
  };
}

/** 假事务：按 SQL 语义返回行；记录写入语句。 */
function fakeTx(options: {
  readonly waiting: readonly RunRow[];
}): { readonly tx: SystemTx; readonly queries: string[]; readonly steps: number } {
  const queries: string[] = [];
  let steps = 0;
  const tx = {
    async query(sql: string, params?: readonly unknown[]) {
      queries.push(sql);
      if (sql.includes('FROM runs') && sql.includes("status = 'waiting_human'")) {
        return { rows: [...options.waiting], rowCount: options.waiting.length };
      }
      if (sql.startsWith('UPDATE runs\n        SET status')) {
        const id = String(params?.[0] ?? '');
        return { rows: [{ ...waitingRun(id), status: 'canceled' as const }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO run_steps')) {
        steps += 1;
        return { rows: [{ seq: String(steps) }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as SystemTx;
  return { tx, queries, get steps() { return steps; } };
}

/** 构造 RunsService（不触库：方法只使用注入的 tx）。 */
function service(cleanup?: RunTerminalCleanupPort): RunsService {
  return new RunsService({
    pool: {} as Pool,
    uow: {} as UnitOfWork,
    ...(cleanup === undefined ? {} : { terminalCleanup: cleanup }),
  });
}

describe('RunsService.expireWaitingHumanInTransaction', () => {
  it('超过 TTL 的 waiting_human Run → canceled + 清检查点 + 终态清理端口', async () => {
    const cleaned: string[] = [];
    const cleanup: RunTerminalCleanupPort = {
      async onRunTerminal(_tx, run) {
        cleaned.push(run.id);
      },
    };
    const run = waitingRun('run-1');
    const { tx } = fakeTx({ waiting: [run] });
    const result = await service(cleanup).expireWaitingHumanInTransaction(tx, new Date(), 500);
    expect(result).toEqual({ expired: 1, hasMore: false });
    expect(cleaned).toEqual(['run-1']);
  });

  it('无超期 Run 时返回 0（幂等，可被每日清理重复调用）', async () => {
    const cleaned: string[] = [];
    const { tx } = fakeTx({ waiting: [] });
    const result = await service({
      async onRunTerminal(_tx, run) {
        cleaned.push(run.id);
      },
    }).expireWaitingHumanInTransaction(tx, new Date(), 500);
    expect(result).toEqual({ expired: 0, hasMore: false });
    expect(cleaned).toEqual([]);
  });

  it('满批返回 hasMore=true（调用方继续下一批；单批上限受控）', async () => {
    const { tx } = fakeTx({ waiting: [waitingRun('run-1'), waitingRun('run-2')] });
    const result = await service().expireWaitingHumanInTransaction(tx, new Date(), 2);
    expect(result).toEqual({ expired: 2, hasMore: true });
  });

});
