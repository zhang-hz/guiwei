/**
 * 通知目标投影与任务类型标签单元测试。
 *
 * 覆盖：
 * - `jobTypeLabel` 必须覆盖 0.8.x 实际任务类型 `clay.*`（源回归：通知正文显示“后台任务”），
 *   旧 `model.*` 键保留兼容，未知类型回落“后台任务”；
 * - `mapNotificationDto` 对任务通知输出深链/聚合投影字段（`runId`/`jobType`/`modelId`/`objectName`），
 *   非任务目标保持原有 `{type,id}` 契约。
 *
 * 纯函数测试：不连接数据库、不启动 HTTP。
 */
import { describe, expect, it } from 'vitest';

import { jobTypeLabel } from './event-notifier.js';
import { mapNotificationDto } from './notification-service.js';
import type { NotificationRow } from './types.js';
import type { JobTargetProjectionRow } from './repository.js';

/** 通知行夹具。 */
function row(patch: Partial<NotificationRow>): NotificationRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    family_id: '22222222-2222-4222-8222-222222222222',
    member_id: null,
    kind: 'system',
    target_type: 'job',
    target_id: '33333333-3333-4333-8333-333333333333',
    title: '任务失败',
    body: '任务多次重试后失败：模型生成',
    state: 'unread',
    dedupe_key: 'job.dead:33333333-3333-4333-8333-333333333333',
    created_at: new Date('2026-11-28T15:39:20.000Z'),
    read_at: null,
    ...patch,
  };
}

/** 任务目标投影夹具。 */
const projection: JobTargetProjectionRow = {
  job_id: '33333333-3333-4333-8333-333333333333',
  job_type: 'clay.generate',
  job_status: 'dead',
  run_id: '44444444-4444-4444-8444-444444444444',
  model_id: '55555555-5555-4555-8555-555555555555',
  object_name: '玻璃金字塔',
};

describe('jobTypeLabel', () => {
  it('覆盖 0.8.x 实际 clay.* 任务类型', () => {
    expect(jobTypeLabel('clay.generate')).toBe('模型生成');
    expect(jobTypeLabel('clay.render')).toBe('模型渲染');
    expect(jobTypeLabel('clay.review')).toBe('模型检查');
    expect(jobTypeLabel('clay.publish')).toBe('模型发布');
    expect(jobTypeLabel('clay.recompile')).toBe('模型重新编译');
    expect(jobTypeLabel('ops.cleanup')).toBe('运维清理');
    expect(jobTypeLabel('notify.reminder.scan')).toBe('提醒扫描');
  });

  it('旧 model.* 键保留兼容，未知类型回落“后台任务”', () => {
    expect(jobTypeLabel('model.generate')).toBe('模型生成');
    expect(jobTypeLabel('unknown.future')).toBe('后台任务');
  });
});

describe('mapNotificationDto 任务目标投影', () => {
  it('任务通知输出 runId/jobType/对象/事件状态/次数（深链 + 按对象聚合字段）', () => {
    const dto = mapNotificationDto(row({}), projection, 3);
    expect(dto.target).toEqual({
      type: 'job',
      id: projection.job_id,
      runId: projection.run_id,
      jobType: 'clay.generate',
      modelId: projection.model_id,
      objectType: 'model',
      objectName: '玻璃金字塔',
      eventStatus: 'dead',
      occurrences: 3,
    });
  });

  it('关联任务/模型已被清理时任务字段回落 null（客户端保留列表兜底）', () => {
    const dto = mapNotificationDto(row({}), undefined);
    expect(dto.target).toEqual({
      type: 'job',
      id: '33333333-3333-4333-8333-333333333333',
      runId: null,
      jobType: null,
      modelId: null,
      objectType: null,
      objectName: null,
      eventStatus: null,
    });
  });

  it('非任务目标保持原有 {type,id} 契约（不携带任务字段）', () => {
    const dto = mapNotificationDto(
      row({ target_type: 'family_member', target_id: '66666666-6666-4666-8666-666666666666' }),
      projection,
    );
    expect(dto.target).toEqual({
      type: 'family_member',
      id: '66666666-6666-4666-8666-666666666666',
    });
  });

  it('读取时间与正文映射不受投影影响', () => {
    const readAt = new Date('2026-11-29T00:00:00.000Z');
    expect(mapNotificationDto(row({ state: 'read', read_at: readAt }), projection)).toMatchObject({
      state: 'read',
      readAt: readAt.toISOString(),
      title: '任务失败',
      body: '任务多次重试后失败：模型生成',
    });
  });
});
