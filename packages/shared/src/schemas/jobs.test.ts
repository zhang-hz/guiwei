/**
 * 任务域契约测试（data-and-api §7.14）。
 *
 * 覆盖：任务/错误体/响应字段对照、状态与阶段、人工闸门字段。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.14、§3.2（jobs 状态机）。
 */
import { describe, it } from 'vitest';

import { Job, JobError, JobIdParams, JobResponse } from './jobs.js';
import { jobSample } from './__fixtures__/platform-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

describe('任务域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(JobError, ['code', 'message', 'stage']);
    expectShapeKeys(Job, [
      'id',
      'type',
      'status',
      'stage',
      'progress',
      'message',
      'runId',
      'waitingHuman',
      'runStatus',
      'waitingReason',
      'result',
      'error',
      'attempts',
      'maxAttempts',
      'cancelRequestedAt',
      'createdAt',
      'updatedAt',
      'finishedAt',
    ]);
    expectShapeKeys(JobResponse, ['job']);
    expectShapeKeys(JobIdParams, ['id']);
  });
});

describe('任务域样例与边界', () => {
  it('运行中/终态/人工闸门任务可解析', () => {
    parseSample(Job, jobSample);
    parseSample(Job, {
      ...jobSample,
      status: 'running',
      runId: 'run-1',
      waitingHuman: true,
      runStatus: 'waiting_human',
      waitingReason: 'family_preview',
      result: { waitingHuman: true },
    });
    parseSample(Job, {
      ...jobSample,
      status: 'dead',
      error: { code: 'MODEL_GENERATION_FAILED', message: '生成失败', stage: 'rendering' },
      progress: 72,
      finishedAt: '2026-11-08T09:05:00Z',
    });
  });

  it('状态/进度/类型边界', () => {
    expectRejects(Job, [{ ...jobSample, status: 'pending' }]);
    expectRejects(Job, [{ ...jobSample, status: 'processing' }]);
    expectRejects(Job, [{ ...jobSample, progress: 101 }]);
    expectRejects(Job, [{ ...jobSample, type: 'model.unknown' }]);
    expectRejects(JobError, [{ code: 'X', message: 'x' }]);
  });
});
