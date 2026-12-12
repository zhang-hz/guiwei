/**
 * Clay Run 终态收敛单元测试（P0 G-02/G-03/G-04 回归）。
 *
 * 覆盖：任务 canceled/dead 终态驱动 Run 收敛并清理工作区/检查点；非 Clay 任务与 done 不误收敛；
 * 已终态 Run 幂等补齐清理；waiting_human TTL 委托与终态残留分批收敛计数。
 *
 * 假事务/假 Run 端口：不连接数据库。
 */
import type { JobSettledInput } from '../../jobs/types.js';
import type { RunRow } from '../../runs/types.js';
import type { SystemTx } from '../../db/uow.js';
import { describe, expect, it } from 'vitest';

import {
  createClayRunConvergence,
  createClayTerminalCleanup,
  type ClayRunConvergenceRunsPort,
} from './run-convergence.js';

/** 生产 Run 夹具。 */
function runRow(patch: Partial<RunRow> = {}): RunRow {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    job_id: '33333333-3333-4333-8333-333333333333',
    family_id: '22222222-2222-4222-8222-222222222222',
    kind: 'production',
    capability: 'model.generate',
    profile: 'clay-author',
    profile_version: 1,
    call_version: null,
    status: 'running',
    waiting_reason: null,
    input: {},
    output: null,
    error: null,
    checkpoint: { stage: 'authoring' },
    created_at: new Date('2026-11-28T15:31:16.000Z'),
    updated_at: new Date('2026-11-28T15:31:16.000Z'),
    finished_at: null,
    ...patch,
  };
}

/** 记录调用的假 Run 端口与事务。 */
function fakeRuns(run: RunRow | null) {
  const calls: string[] = [];
  const port: ClayRunConvergenceRunsPort = {
    async getByJobIdForUpdate() {
      calls.push('getByJobIdForUpdate');
      return run;
    },
    async failInTransaction(_tx, runId, error) {
      calls.push(`fail:${runId}:${error.code}`);
      return runRow({ status: 'failed' });
    },
    async cancelInTransaction(_tx, runId, reason) {
      calls.push(`cancel:${runId}:${reason}`);
      return runRow({ status: 'canceled' });
    },
    async clearCheckpoint(_tx, runId) {
      calls.push(`clearCheckpoint:${runId}`);
      return runRow();
    },
    async expireWaitingHumanInTransaction(_tx, _before, limit) {
      calls.push(`expire:${limit}`);
      return { expired: 2, hasMore: false };
    },
    async clearTerminalCheckpointsInTransaction(_tx, limit) {
      calls.push(`clearTerminalCheckpoints:${limit}`);
      return 3;
    },
  };
  return { port, calls };
}

/** 假事务：记录 SQL 并按语句前缀返回 rowCount。 */
function fakeTx(workspaceDeletes: number, terminalWorkspaceDeletes: number): {
  readonly tx: SystemTx;
  readonly queries: string[];
} {
  const queries: string[] = [];
  const tx = {
    async query(sql: string) {
      queries.push(sql);
      if (sql.startsWith('DELETE FROM model_workspaces WHERE run_id = $1')) {
        return { rowCount: workspaceDeletes };
      }
      if (sql.includes('DELETE FROM model_workspaces')) {
        return { rowCount: terminalWorkspaceDeletes };
      }
      return { rowCount: 0 };
    },
  } as unknown as SystemTx;
  return { tx, queries };
}

/** 构造终态输入。 */
function settled(patch: Partial<JobSettledInput> = {}): JobSettledInput {
  return {
    jobId: '33333333-3333-4333-8333-333333333333',
    jobType: 'clay.generate',
    familyId: '22222222-2222-4222-8222-222222222222',
    status: 'canceled',
    ...patch,
  };
}

describe('createClayRunConvergence.onJobSettled', () => {
  it('非 Clay 任务与 done 终态不收敛 Run（正常等待确认由闸门路径处理）', async () => {
    const fake = fakeRuns(runRow());
    const convergence = createClayRunConvergence({ runs: fake.port });
    const { tx } = fakeTx(1, 1);
    await convergence.onJobSettled(tx, settled({ jobType: 'media.gc', status: 'dead' }));
    await convergence.onJobSettled(tx, settled({ status: 'done' }));
    expect(fake.calls).toEqual([]);
  });

  it('任务取消 → Run canceled + 清检查点 + 删工作区（G-03）', async () => {
    const fake = fakeRuns(runRow());
    const convergence = createClayRunConvergence({ runs: fake.port });
    const { tx, queries } = fakeTx(1, 0);
    await convergence.onJobSettled(tx, settled({ status: 'canceled' }));
    expect(fake.calls).toEqual([
      'getByJobIdForUpdate',
      `cancel:${runRow().id}:job_canceled`,
      `clearCheckpoint:${runRow().id}`,
    ]);
    expect(queries.some((sql) => sql.startsWith('DELETE FROM model_workspaces WHERE run_id = $1'))).toBe(true);
  });

  it('任务死信 → Run failed（带错误码）+ 清检查点 + 删工作区（G-02/G-03）', async () => {
    const fake = fakeRuns(runRow());
    const convergence = createClayRunConvergence({ runs: fake.port });
    const { tx } = fakeTx(1, 0);
    await convergence.onJobSettled(
      tx,
      settled({
        status: 'dead',
        error: { code: 'JOB_TIMEOUT', message: '超时', stage: null, retryable: true },
      }),
    );
    expect(fake.calls).toEqual([
      'getByJobIdForUpdate',
      `fail:${runRow().id}:JOB_TIMEOUT`,
      `clearCheckpoint:${runRow().id}`,
    ]);
  });

  it('Run 已终态时幂等补齐清理（不重复迁移状态）', async () => {
    const fake = fakeRuns(runRow({ status: 'failed', checkpoint: null }));
    const convergence = createClayRunConvergence({ runs: fake.port });
    const { tx } = fakeTx(1, 0);
    await convergence.onJobSettled(tx, settled({ status: 'dead' }));
    expect(fake.calls).toEqual(['getByJobIdForUpdate', `clearCheckpoint:${runRow().id}`]);
  });

  it('关联 Run 不存在（非生成任务/已随保留策略清理）时不报错', async () => {
    const fake = fakeRuns(null);
    const convergence = createClayRunConvergence({ runs: fake.port });
    const { tx } = fakeTx(0, 0);
    await convergence.onJobSettled(tx, settled({ status: 'dead' }));
    expect(fake.calls).toEqual(['getByJobIdForUpdate']);
  });
});

describe('createClayRunConvergence 批量收敛端口', () => {
  it('expireWaitingHuman 委托 RunsService 事务方法（G-04）', async () => {
    const fake = fakeRuns(runRow());
    const convergence = createClayRunConvergence({ runs: fake.port });
    const { tx } = fakeTx(0, 0);
    await expect(convergence.expireWaitingHuman(tx, new Date(), 500)).resolves.toEqual({
      expired: 2,
      hasMore: false,
    });
    expect(fake.calls).toContain('expire:500');
  });

  it('settleTerminalResidue 合并检查点与工作区清理计数并给出 hasMore', async () => {
    const fake = fakeRuns(runRow());
    const convergence = createClayRunConvergence({ runs: fake.port });
    // 检查点 3 行、工作区 4 行，均未达单批上限 5 → 一轮收敛完成。
    const { tx, queries } = fakeTx(0, 4);
    await expect(convergence.settleTerminalResidue(tx, 5)).resolves.toEqual({
      converged: 3 + 4,
      hasMore: false,
    });
    expect(queries.some((sql) => sql.includes('DELETE FROM model_workspaces'))).toBe(true);
  });
});

describe('createClayTerminalCleanup', () => {
  it('生产 Run 进入终态时删除工作区；运行时 Run 不动业务表', async () => {
    const cleanup = createClayTerminalCleanup();
    const { tx, queries } = fakeTx(1, 0);
    await cleanup.onRunTerminal(tx, runRow());
    expect(queries.some((sql) => sql.startsWith('DELETE FROM model_workspaces WHERE run_id = $1'))).toBe(true);

    const runtimeQueries: string[] = [];
    const runtimeTx = {
      async query(sql: string) {
        runtimeQueries.push(sql);
        return { rowCount: 1 };
      },
    } as unknown as SystemTx;
    await cleanup.onRunTerminal(runtimeTx, runRow({ kind: 'runtime' }));
    expect(runtimeQueries).toEqual([]);
  });
});
