/**
 * 状态机迁移表测试。
 *
 * 覆盖：任务/Run/上传/导出/发布/内容/通知/邀请/会话/物品的合法与非法迁移、终态判定、表结构自洽。
 * 权威：data-and-api §3.2；不变量 CT-18（非法迁移被拒绝）。
 */
import { describe, expect, it } from 'vitest';

import {
  canTransition,
  CATALOG_ENTRY_TRANSITIONS,
  EXPORT_JOB_TRANSITIONS,
  INVITATION_TRANSITIONS,
  isTerminalState,
  ITEM_TRANSITIONS,
  JOB_TRANSITIONS,
  nextStates,
  NOTIFICATION_TRANSITIONS,
  RUN_TRANSITIONS,
  SESSION_TRANSITIONS,
  UPLOAD_SESSION_TRANSITIONS,
  type TransitionMap,
  CODE_TRANSITIONS,
} from './state-machines.js';

/** 断言迁移表自洽：目标状态均为表内键，且允许边都是表内状态。 */
function expectWellFormed(map: TransitionMap<string>): void {
  for (const [from, targets] of Object.entries(map)) {
    expect(targets).not.toContain(from);
    for (const target of targets) {
      expect(Object.keys(map)).toContain(target);
    }
  }
}

describe('jobs', () => {
  it('合法迁移：排队→执行→完成/重试/死信/取消', () => {
    expect(canTransition(JOB_TRANSITIONS, 'queued', 'running')).toBe(true);
    expect(canTransition(JOB_TRANSITIONS, 'running', 'done')).toBe(true);
    expect(canTransition(JOB_TRANSITIONS, 'running', 'queued')).toBe(true);
    expect(canTransition(JOB_TRANSITIONS, 'running', 'dead')).toBe(true);
    expect(canTransition(JOB_TRANSITIONS, 'running', 'canceled')).toBe(true);
    expect(canTransition(JOB_TRANSITIONS, 'queued', 'canceled')).toBe(true);
  });

  it('非法迁移与终态：无 pending，终态不可逆', () => {
    expect(canTransition(JOB_TRANSITIONS, 'queued', 'done')).toBe(false);
    expect(canTransition(JOB_TRANSITIONS, 'done', 'running')).toBe(false);
    expect(canTransition(JOB_TRANSITIONS, 'canceled', 'queued')).toBe(false);
    expect(isTerminalState(JOB_TRANSITIONS, 'done')).toBe(true);
    expect(isTerminalState(JOB_TRANSITIONS, 'dead')).toBe(false);
    expect(canTransition(JOB_TRANSITIONS, 'dead', 'queued')).toBe(true);
    expect(Object.keys(JOB_TRANSITIONS)).not.toContain('pending');
  });
});

describe('runs', () => {
  it('人工闸门等待态可恢复/通过/失败/取消', () => {
    expect(canTransition(RUN_TRANSITIONS, 'queued', 'running')).toBe(true);
    expect(canTransition(RUN_TRANSITIONS, 'running', 'waiting_human')).toBe(true);
    expect(canTransition(RUN_TRANSITIONS, 'waiting_human', 'running')).toBe(true);
    expect(canTransition(RUN_TRANSITIONS, 'waiting_human', 'done')).toBe(true);
    expect(canTransition(RUN_TRANSITIONS, 'waiting_human', 'failed')).toBe(true);
    expect(canTransition(RUN_TRANSITIONS, 'waiting_human', 'canceled')).toBe(true);
  });

  it('终态不可逆，queued 不能直接 done', () => {
    expect(canTransition(RUN_TRANSITIONS, 'queued', 'done')).toBe(false);
    expect(canTransition(RUN_TRANSITIONS, 'done', 'waiting_human')).toBe(false);
    expect(isTerminalState(RUN_TRANSITIONS, 'canceled')).toBe(true);
  });
});

describe('上传与导出', () => {
  it('上传会话 open → 三个互斥终态', () => {
    expect(canTransition(UPLOAD_SESSION_TRANSITIONS, 'open', 'completed')).toBe(true);
    expect(canTransition(UPLOAD_SESSION_TRANSITIONS, 'open', 'aborted')).toBe(true);
    expect(canTransition(UPLOAD_SESSION_TRANSITIONS, 'open', 'expired')).toBe(true);
    expect(canTransition(UPLOAD_SESSION_TRANSITIONS, 'completed', 'open')).toBe(false);
    expect(isTerminalState(UPLOAD_SESSION_TRANSITIONS, 'expired')).toBe(true);
  });

  it('导出任务 queued → processing → ready → expired', () => {
    expect(canTransition(EXPORT_JOB_TRANSITIONS, 'queued', 'processing')).toBe(true);
    expect(canTransition(EXPORT_JOB_TRANSITIONS, 'processing', 'ready')).toBe(true);
    expect(canTransition(EXPORT_JOB_TRANSITIONS, 'processing', 'failed')).toBe(true);
    expect(canTransition(EXPORT_JOB_TRANSITIONS, 'ready', 'expired')).toBe(true);
    expect(canTransition(EXPORT_JOB_TRANSITIONS, 'failed', 'ready')).toBe(false);
  });
});

describe('发布状态', () => {
  it('发布状态：draft → validated → in_review → approved → published', () => {
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'draft', 'validated')).toBe(true);
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'validated', 'in_review')).toBe(true);
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'in_review', 'approved')).toBe(true);
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'approved', 'published')).toBe(true);
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'published', 'archived')).toBe(true);
  });

  it('审查驳回与修订都回到 draft；终态 archived 不可逆', () => {
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'rejected', 'draft')).toBe(true);
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'in_review', 'draft')).toBe(true);
    expect(canTransition(CATALOG_ENTRY_TRANSITIONS, 'archived', 'draft')).toBe(false);
    expect(isTerminalState(CATALOG_ENTRY_TRANSITIONS, 'archived')).toBe(true);
  });
});

describe('通知、邀请、会话与物品', () => {
  it('通知状态迁移与 dismissed 免打扰窗口重开', () => {
    expect(canTransition(NOTIFICATION_TRANSITIONS, 'unread', 'read')).toBe(true);
    expect(canTransition(NOTIFICATION_TRANSITIONS, 'unread', 'dismissed')).toBe(true);
    expect(canTransition(NOTIFICATION_TRANSITIONS, 'read', 'handled')).toBe(true);
    expect(canTransition(NOTIFICATION_TRANSITIONS, 'dismissed', 'unread')).toBe(true);
    expect(canTransition(NOTIFICATION_TRANSITIONS, 'handled', 'unread')).toBe(false);
  });

  it('邀请所有终态不可复用', () => {
    for (const terminal of ['accepted', 'expired', 'revoked', 'exhausted'] as const) {
      expect(isTerminalState(INVITATION_TRANSITIONS, terminal)).toBe(true);
    }
    expect(canTransition(INVITATION_TRANSITIONS, 'active', 'accepted')).toBe(true);
  });

  it('会话 active → revoked | expired', () => {
    expect(canTransition(SESSION_TRANSITIONS, 'active', 'revoked')).toBe(true);
    expect(canTransition(SESSION_TRANSITIONS, 'active', 'expired')).toBe(true);
    expect(canTransition(SESSION_TRANSITIONS, 'revoked', 'active')).toBe(false);
  });

  it('物品状态迁移与位置正交', () => {
    expect(canTransition(ITEM_TRANSITIONS, 'stored', 'lent')).toBe(true);
    expect(canTransition(ITEM_TRANSITIONS, 'lent', 'stored')).toBe(true);
    expect(canTransition(ITEM_TRANSITIONS, 'lost', 'stored')).toBe(true);
    expect(canTransition(ITEM_TRANSITIONS, 'wishlist', 'stored')).toBe(true);
    expect(canTransition(ITEM_TRANSITIONS, 'discarded', 'stored')).toBe(false);
    expect(nextStates(ITEM_TRANSITIONS, 'stored')).toContain('lent');
  });
});

describe('迁移表结构自洽', () => {
  it('所有表的目标状态都有定义，且不存在自迁移', () => {
    for (const map of [
      JOB_TRANSITIONS,
      RUN_TRANSITIONS,
      UPLOAD_SESSION_TRANSITIONS,
      EXPORT_JOB_TRANSITIONS,
      CATALOG_ENTRY_TRANSITIONS,
      NOTIFICATION_TRANSITIONS,
      INVITATION_TRANSITIONS,
      SESSION_TRANSITIONS,
      ITEM_TRANSITIONS,
    ] as readonly TransitionMap<string>[]) {
      expectWellFormed(map);
    }
  });
});

describe('标签码状态机（CODE_TRANSITIONS）', () => {
  it('active 只能进入 retired，retired 为终态', () => {
    expect(CODE_TRANSITIONS).toEqual({ active: ['retired'], retired: [] });
    expect(CODE_TRANSITIONS.active).toContain('retired');
    expect(CODE_TRANSITIONS.retired).toHaveLength(0);
  });
});
