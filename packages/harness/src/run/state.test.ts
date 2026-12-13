/**
 * Run 状态机辅助测试。
 *
 * 覆盖：运行时 Run 只允许 running → 终态；生产 Run 复用共享迁移表（含 queued→canceled 与闸门往返）；
 * 终态判定与非法迁移抛错。
 */
import { describe, expect, it } from 'vitest';

import { assertRunTransition, canTransitionRun, isTerminalRunStatus } from './state.js';

describe('Run 状态机', () => {
  it('运行时 Run 不允许 queued/waiting_human', () => {
    expect(canTransitionRun('runtime', 'running', 'done')).toBe(true);
    expect(canTransitionRun('runtime', 'running', 'failed')).toBe(true);
    expect(canTransitionRun('runtime', 'running', 'canceled')).toBe(true);
    expect(canTransitionRun('runtime', 'running', 'waiting_human')).toBe(false);
    expect(canTransitionRun('runtime', 'queued', 'running')).toBe(false);
    expect(canTransitionRun('runtime', 'running', 'queued')).toBe(false);
  });

  it('生产 Run 复用共享迁移表', () => {
    expect(canTransitionRun('production', 'queued', 'running')).toBe(true);
    expect(canTransitionRun('production', 'queued', 'canceled')).toBe(true);
    expect(canTransitionRun('production', 'running', 'waiting_human')).toBe(true);
    expect(canTransitionRun('production', 'waiting_human', 'running')).toBe(true);
    expect(canTransitionRun('production', 'waiting_human', 'done')).toBe(true);
    expect(canTransitionRun('production', 'waiting_human', 'failed')).toBe(true);
    expect(canTransitionRun('production', 'waiting_human', 'canceled')).toBe(true);
    expect(canTransitionRun('production', 'done', 'running')).toBe(false);
    expect(canTransitionRun('production', 'failed', 'running')).toBe(false);
  });

  it('同状态自迁移按非法处理', () => {
    expect(canTransitionRun('production', 'running', 'running')).toBe(false);
    expect(canTransitionRun('production', 'waiting_human', 'waiting_human')).toBe(false);
  });

  it('终态判定', () => {
    expect(isTerminalRunStatus('done')).toBe(true);
    expect(isTerminalRunStatus('failed')).toBe(true);
    expect(isTerminalRunStatus('canceled')).toBe(true);
    expect(isTerminalRunStatus('running')).toBe(false);
    expect(isTerminalRunStatus('waiting_human')).toBe(false);
    expect(isTerminalRunStatus('queued')).toBe(false);
  });

  it('非法迁移抛错', () => {
    expect(() => assertRunTransition('runtime', 'running', 'waiting_human')).toThrow(/非法 Run 状态迁移/);
    expect(() => assertRunTransition('production', 'done', 'running')).toThrow(/非法 Run 状态迁移/);
    expect(() => assertRunTransition('production', 'queued', 'running')).not.toThrow();
  });
});

describe('Run 状态机边界（SSE/任务状态契约，ADR-155）', () => {
  const ALL_STATUSES = ['queued', 'running', 'waiting_human', 'done', 'failed', 'canceled'] as const;
  const TERMINAL = ['done', 'failed', 'canceled'] as const;

  it('终态不可离开：done/failed/canceled → 任意状态均非法（含自迁移）', () => {
    for (const from of TERMINAL) {
      for (const to of ALL_STATUSES) {
        expect(canTransitionRun('production', from, to), `${from} → ${to}`).toBe(false);
        expect(() => assertRunTransition('production', from, to), `${from} → ${to}`).toThrow(
          /非法 Run 状态迁移/,
        );
      }
      expect(canTransitionRun('runtime', from, 'running')).toBe(false);
    }
  });

  it('queued 不能直接 done/failed/waiting_human：终态只能经 running（或取消直达）', () => {
    expect(canTransitionRun('production', 'queued', 'running')).toBe(true);
    expect(canTransitionRun('production', 'queued', 'canceled')).toBe(true);
    for (const to of ['waiting_human', 'done', 'failed'] as const) {
      expect(canTransitionRun('production', 'queued', to), `queued → ${to}`).toBe(false);
    }
  });

  it('waiting_human 只能回 running 或直接终态，不能回 queued', () => {
    expect(canTransitionRun('production', 'waiting_human', 'running')).toBe(true);
    expect(canTransitionRun('production', 'waiting_human', 'canceled')).toBe(true);
    expect(canTransitionRun('production', 'waiting_human', 'queued')).toBe(false);
  });

  it('运行时 Run 不进入 waiting_human/queued，终态不可逆', () => {
    expect(canTransitionRun('runtime', 'running', 'waiting_human')).toBe(false);
    expect(canTransitionRun('runtime', 'queued', 'running')).toBe(false);
    expect(canTransitionRun('runtime', 'done', 'running')).toBe(false);
    expect(canTransitionRun('runtime', 'canceled', 'running')).toBe(false);
  });
});
