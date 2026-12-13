import { describe, expect, it } from 'vitest';

import { computeRetryDelayMs } from '../../src/jobs/service';
import { isTerminalJobStatus, mapJobDetailToDto, type JobDetailRow } from '../../src/jobs/types';

/**
 * 任务基础设施纯函数单元测试（无 IO）：
 * - 重试退避策略（backend.md §7.3：指数退避 + 20% 抖动 + 10 分钟上限）；
 * - 任务详情 → API DTO 的映射（camelCase/时间格式/等待人工与结果提取）；
 * - 终态判定。
 */

describe('computeRetryDelayMs', () => {
  it('默认按 30s 指数退避', () => {
    expect(computeRetryDelayMs('ops.cleanup', 1, () => 0)).toBe(30_000);
    expect(computeRetryDelayMs('ops.cleanup', 2, () => 0)).toBe(60_000);
    expect(computeRetryDelayMs('ops.cleanup', 3, () => 0)).toBe(120_000);
  });

  it('按任务类型使用不同退避基数', () => {
    expect(computeRetryDelayMs('media.thumbnail', 1, () => 0)).toBe(5_000);
    expect(computeRetryDelayMs('search.index.item', 1, () => 0)).toBe(2_000);
  });

  it('抖动最多增加 20%', () => {
    expect(computeRetryDelayMs('ops.cleanup', 1, () => 1)).toBe(36_000);
    expect(computeRetryDelayMs('ops.cleanup', 1, () => 0.5)).toBe(33_000);
  });

  it('指数退避不超过 10 分钟上限', () => {
    expect(computeRetryDelayMs('ops.cleanup', 10, () => 0)).toBe(600_000);
    expect(computeRetryDelayMs('ops.cleanup', 10, () => 1)).toBe(720_000);
  });
});

/** 构造任务详情行（字段与仓储查询一致）。 */
function buildDetailRow(overrides: Partial<JobDetailRow> = {}): JobDetailRow {
  const createdAt = new Date('2026-11-09T08:00:00.000Z');
  return {
    id: 'job-1',
    family_id: 'family-1',
    type: 'model.generate',
    payload: {},
    status: 'running',
    priority: 0,
    run_at: createdAt,
    attempts: 1,
    max_attempts: 3,
    progress: 50,
    stage: 'rendering',
    idempotency_key: null,
    cancel_requested_at: null,
    last_error: null,
    created_at: createdAt,
    updated_at: createdAt,
    finished_at: null,
    run_id: null,
    run_status: null,
    waiting_reason: null,
    progress_data: null,
    done_data: null,
    ...overrides,
  };
}

describe('mapJobDetailToDto', () => {
  it('映射基础字段与 ISO 时间', () => {
    const dto = mapJobDetailToDto(buildDetailRow());

    expect(dto.id).toBe('job-1');
    expect(dto.status).toBe('running');
    expect(dto.createdAt).toBe('2026-11-09T08:00:00.000Z');
    expect(dto.finishedAt).toBeNull();
    expect(dto.waitingHuman).toBe(false);
  });

  it('从进度/完成事件提取 message 与 result', () => {
    const dto = mapJobDetailToDto(
      buildDetailRow({
        status: 'done',
        progress: 100,
        stage: 'done',
        finished_at: new Date('2026-11-09T08:01:00.000Z'),
        progress_data: { jobId: 'job-1', status: 'running', stage: 'rendering', progress: 90, message: '渲染中' },
        done_data: {
          jobId: 'job-1',
          status: 'done',
          stage: 'done',
          progress: 100,
          result: { modelId: 'model-1', revision: 2 },
        },
      }),
    );

    expect(dto.message).toBe('渲染中');
    expect(dto.result).toEqual({ modelId: 'model-1', revision: 2 });
    expect(dto.finishedAt).toBe('2026-11-09T08:01:00.000Z');
  });

  it('waiting_human 的 Run 让 waitingHuman 为 true 并透出原因', () => {
    const dto = mapJobDetailToDto(
      buildDetailRow({
        run_id: 'run-1',
        run_status: 'waiting_human',
        waiting_reason: 'family_preview',
      }),
    );

    expect(dto.waitingHuman).toBe(true);
    expect(dto.runId).toBe('run-1');
    expect(dto.runStatus).toBe('waiting_human');
    expect(dto.waitingReason).toBe('family_preview');
  });

  it('done 事件 result.waitingHuman=true 同样暴露闸门态', () => {
    const dto = mapJobDetailToDto(
      buildDetailRow({
        status: 'done',
        done_data: { jobId: 'job-1', status: 'done', stage: 'awaiting_preview', progress: 100, result: { waitingHuman: true } },
      }),
    );

    expect(dto.waitingHuman).toBe(true);
  });
});

describe('isTerminalJobStatus', () => {
  it('done/dead/canceled 为终态，queued/running 不是', () => {
    expect(isTerminalJobStatus('done')).toBe(true);
    expect(isTerminalJobStatus('dead')).toBe(true);
    expect(isTerminalJobStatus('canceled')).toBe(true);
    expect(isTerminalJobStatus('queued')).toBe(false);
    expect(isTerminalJobStatus('running')).toBe(false);
  });
});
