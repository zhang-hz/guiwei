/**
 * 通知服务「全部清空」契约测试（data-and-api §7.13）。
 *
 * 覆盖：仅按当前家庭 + 成员可见性删除（家庭广播 + 本人直接通知）、返回删除数、
 * 清空审计只记数量不记内容、重复清空幂等返回 0、审计失败上抛由事务回滚。
 * 不启动数据库：用记录型 `SqlExecutor` 断言 SQL 形状与参数，事务语义由 UoW/集成测试覆盖。
 */
import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';

import type { SqlExecutor } from '../../db/query.js';
import { NOTIFY_CLEAR_AUDIT_ACTION, createNotificationService } from './notification-service.js';

/** 单次 SQL 调用记录。 */
interface SqlCall {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** 记录型执行器：按 SQL 首关键字返回可控行数。 */
function createRecordingExecutor(options: {
  readonly deleted?: number;
  readonly auditError?: Error;
} = {}): { executor: SqlExecutor; calls: SqlCall[] } {
  const calls: SqlCall[] = [];
  const executor: SqlExecutor = {
    query: (async <R extends QueryResultRow>(
      text: string,
      values: readonly unknown[] = [],
    ): Promise<QueryResult<R>> => {
      calls.push({ text, values });
      if (text.startsWith('INSERT INTO audit_logs') && options.auditError !== undefined) {
        throw options.auditError;
      }
      const rowCount = text.startsWith('DELETE FROM notifications')
        ? (options.deleted ?? 0)
        : 1;
      return { rows: [], rowCount, command: '', oid: 0, fields: [] } as QueryResult<R>;
    }) as SqlExecutor['query'],
  };
  return { executor, calls };
}

/** 查看者作用域夹具。 */
const VIEWER = { familyId: 'family-1', memberId: 'member-1', userId: 'user-1' } as const;

/** 审计上下文夹具。 */
const AUDIT = { actorUserId: 'user-1', sessionId: 'session-1', requestId: 'req-1' } as const;

describe('通知服务：全部清空', () => {
  it('只按当前家庭与成员可见性删除，返回删除数', async () => {
    const { executor, calls } = createRecordingExecutor({ deleted: 3 });
    const service = createNotificationService();

    const result = await service.clearAll(executor, VIEWER, AUDIT);

    expect(result).toEqual({ deleted: 3 });
    const deletion = calls.find((call) => call.text.startsWith('DELETE FROM notifications'));
    expect(deletion).toBeDefined();
    expect(deletion?.text).toContain('family_id = $1');
    expect(deletion?.text).toContain('(member_id IS NULL OR member_id = $2::uuid)');
    expect(deletion?.values).toEqual([VIEWER.familyId, VIEWER.memberId]);
    // 不按 id 删除、不带静默类型过滤：清空对已读/未读/已忽略一视同仁。
    expect(deletion?.text).not.toContain('state =');
    expect(deletion?.text).not.toContain('muted');
  });

  it('清空审计与删除同事务写：动作稳定、只记录删除数量', async () => {
    const { executor, calls } = createRecordingExecutor({ deleted: 2 });
    await createNotificationService().clearAll(executor, VIEWER, AUDIT);

    const audit = calls.find((call) => call.text.startsWith('INSERT INTO audit_logs'));
    expect(audit).toBeDefined();
    expect(audit?.text).toContain("'notification'");
    const values = audit?.values ?? [];
    expect(values).toContain(NOTIFY_CLEAR_AUDIT_ACTION);
    expect(values).toContain(VIEWER.familyId);
    expect(values).toContain(AUDIT.actorUserId);
    expect(values).toContain(AUDIT.sessionId);
    expect(values).toContain(AUDIT.requestId);
    expect(values).toContain(JSON.stringify({ deleted: 2 }));
    // 审计参数只含标识与计数，不含通知标题/正文/目标等业务内容。
    const serialized = JSON.stringify(values);
    expect(serialized).not.toContain('标题');
    expect(serialized).not.toContain('正文');
  });

  it('重复清空幂等：返回 0 并照常留痕（记录一次 deleted=0 的清空尝试）', async () => {
    const { executor, calls } = createRecordingExecutor({ deleted: 0 });
    const service = createNotificationService();

    await expect(service.clearAll(executor, VIEWER, AUDIT)).resolves.toEqual({ deleted: 0 });
    expect(calls).toHaveLength(2);
    const audit = calls.find((call) => call.text.startsWith('INSERT INTO audit_logs'));
    expect(audit?.values).toContain(JSON.stringify({ deleted: 0 }));
  });

  it('审计失败向上抛出，由事务边界整体回滚（不伪造成功）', async () => {
    const failure = new Error('audit unavailable');
    const { executor } = createRecordingExecutor({ deleted: 1, auditError: failure });

    await expect(createNotificationService().clearAll(executor, VIEWER, AUDIT)).rejects.toThrow(
      'audit unavailable',
    );
  });
});
