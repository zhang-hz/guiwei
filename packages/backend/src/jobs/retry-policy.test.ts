/**
 * 任务重试白名单单元测试（P0 G-12 回归）。
 *
 * 覆盖：仅 dead 可重试；clay.* 任务在 Run 已终态时拒绝通用重试（防止复活终态副作用）；
 * 非 clay 任务与无 Run 的 clay 任务按死信重试规则放行。
 *
 * 纯函数测试：不连接数据库。
 */
import { describe, expect, it } from 'vitest';

import { evaluateJobRetry, isTerminalRunStatus } from './retry-policy.js';

describe('isTerminalRunStatus', () => {
  it('done/failed/canceled 为终态，queued/running/waiting_human 不是', () => {
    expect(isTerminalRunStatus('done')).toBe(true);
    expect(isTerminalRunStatus('failed')).toBe(true);
    expect(isTerminalRunStatus('canceled')).toBe(true);
    expect(isTerminalRunStatus('queued')).toBe(false);
    expect(isTerminalRunStatus('running')).toBe(false);
    expect(isTerminalRunStatus('waiting_human')).toBe(false);
    expect(isTerminalRunStatus(null)).toBe(false);
  });
});

describe('evaluateJobRetry', () => {
  it('非 dead 任务一律拒绝（JOB_NOT_DEAD）', () => {
    for (const status of ['queued', 'running', 'done', 'canceled'] as const) {
      expect(
        evaluateJobRetry({ jobType: 'media.gc', jobStatus: status, runStatus: null }),
      ).toEqual({ allowed: false, reason: 'JOB_NOT_DEAD' });
    }
  });

  it('clay.* 死信任务在 Run 已终态时拒绝（RUN_TERMINAL）', () => {
    for (const runStatus of ['done', 'failed', 'canceled'] as const) {
      expect(
        evaluateJobRetry({ jobType: 'clay.generate', jobStatus: 'dead', runStatus }),
      ).toEqual({ allowed: false, reason: 'RUN_TERMINAL' });
    }
  });

  it('clay.* 死信任务在 Run 非终态/无 Run 时允许（普通重放）', () => {
    for (const runStatus of ['queued', 'running', 'waiting_human', null] as const) {
      expect(
        evaluateJobRetry({ jobType: 'clay.generate', jobStatus: 'dead', runStatus }),
      ).toEqual({ allowed: true, reason: null });
    }
  });

  it('非 Clay 任务不看 Run 状态，dead 即可重试', () => {
    expect(
      evaluateJobRetry({ jobType: 'media.gc', jobStatus: 'dead', runStatus: 'failed' }),
    ).toEqual({ allowed: true, reason: null });
    expect(
      evaluateJobRetry({ jobType: 'ops.cleanup', jobStatus: 'dead', runStatus: null }),
    ).toEqual({ allowed: true, reason: null });
  });
});
