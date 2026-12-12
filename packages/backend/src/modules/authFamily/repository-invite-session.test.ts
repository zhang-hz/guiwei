/**
 * 家庭邀请列表查询的仓储单元测试（不连接数据库）。
 *
 * 覆盖：`status=pending` 只查询待处理（未撤销/未用尽/未过期）、`status=all` 才含终态历史、
 * 服务端 limit 上限收敛（1..100，默认 50）、计数查询与列表查询的口径、创建时间倒序与参数绑定。
 * 真实 SQL 行为（行过滤/过期判定/清理）由数据库集成测试覆盖。
 */
import { describe, expect, it } from 'vitest';

import type { InvitationRow } from './types.js';
import type { Queryable } from './repository-common.js';
import { listInvitations } from './repository-invite-session.js';

/** 一条邀请行夹具。 */
function invitationRow(overrides: Partial<InvitationRow> = {}): InvitationRow {
  return {
    id: 'invitation-1',
    family_id: 'family-1',
    token_prefix: 'token1',
    role: 'viewer',
    created_by: 'user-1',
    expires_at: new Date('2026-12-12T00:00:00Z'),
    max_uses: 1,
    used_count: 0,
    revoked_at: null,
    created_at: new Date('2026-12-05T00:00:00Z'),
    ...overrides,
  };
}

/** 记录 SQL 与参数的假执行器；按是否计数查询返回不同结果。 */
function fakeDb(options: {
  readonly total?: number;
  readonly pendingCount?: number;
  readonly items?: readonly InvitationRow[];
} = {}): {
  readonly db: Queryable;
  readonly calls: Array<{ sql: string; values: readonly unknown[] }>;
} {
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  const db: Queryable = {
    async query(sql: string, values?: readonly unknown[]) {
      calls.push({ sql, values: values ?? [] });
      if (sql.includes('count(*)')) {
        return {
          rows: [
            {
              total: options.total ?? 0,
              pending_count: options.pendingCount ?? 0,
            },
          ],
          rowCount: 1,
        } as never;
      }
      return { rows: [...(options.items ?? [])], rowCount: options.items?.length ?? 0 } as never;
    },
  };
  return { db, calls };
}

describe('家庭邀请列表查询', () => {
  it('pending：只查询待处理（未撤销/未用尽/未过期），计数与列表同口径', async () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const row = invitationRow();
    const fake = fakeDb({ total: 4, pendingCount: 1, items: [row] });
    const page = await listInvitations(fake.db, 'family-1', {
      status: 'pending',
      limit: 50,
      now,
    });

    expect(page).toEqual({ items: [row], total: 4, pendingCount: 1 });
    expect(fake.calls).toHaveLength(2);

    const [counts, items] = fake.calls;
    // 计数查询：总数 + 待处理数（未撤销、未用尽、未过期）。
    expect(counts!.sql).toContain('count(*)::int AS total');
    expect(counts!.sql).toContain('count(*) FILTER');
    expect(counts!.sql).toContain('revoked_at IS NULL');
    expect(counts!.sql).toContain('used_count < max_uses');
    expect(counts!.sql).toContain('expires_at > $2');
    expect(counts!.values).toEqual(['family-1', now]);

    // 列表查询：与计数同一待处理条件，创建时间倒序，limit 绑定为 $3。
    expect(items!.sql).toContain('revoked_at IS NULL');
    expect(items!.sql).toContain('used_count < max_uses');
    expect(items!.sql).toContain('expires_at > $2');
    expect(items!.sql).toContain('ORDER BY created_at DESC');
    expect(items!.sql).toContain('LIMIT $3');
    expect(items!.values).toEqual(['family-1', now, 50]);
  });

  it('all：返回终态历史，列表不加待处理条件（仍按创建时间倒序 + limit）', async () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const revoked = invitationRow({ id: 'invitation-revoked', revoked_at: new Date('2026-12-01T00:00:00Z') });
    const fake = fakeDb({ total: 2, pendingCount: 1, items: [revoked] });
    const page = await listInvitations(fake.db, 'family-1', {
      status: 'all',
      limit: 20,
      now,
    });

    expect(page.items).toEqual([revoked]);
    expect(page.total).toBe(2);
    expect(page.pendingCount).toBe(1);
    const items = fake.calls[1]!;
    expect(items.sql).not.toContain('revoked_at IS NULL');
    expect(items.sql).not.toContain('expires_at >');
    expect(items.sql).toContain('ORDER BY created_at DESC');
    expect(items.sql).toContain('LIMIT $2');
    expect(items.values).toEqual(['family-1', 20]);
  });

  it('limit 在仓储层再收敛：0/负数回落 50，超过 100 收敛到 100，小数截断', async () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const cases: Array<{ limit: number; expected: number }> = [
      { limit: 0, expected: 50 },
      { limit: -3, expected: 50 },
      { limit: 1000, expected: 100 },
      { limit: 12.9, expected: 12 },
    ];
    for (const item of cases) {
      const fake = fakeDb();
      await listInvitations(fake.db, 'family-1', {
        status: 'pending',
        limit: item.limit,
        now,
      });
      expect(fake.calls[1]!.values[2]).toBe(item.expected);
    }
  });

  it('无记录时仍返回计数结果与空列表（摘要可在 0 条时正确收敛）', async () => {
    const fake = fakeDb({ total: 0, pendingCount: 0, items: [] });
    const page = await listInvitations(fake.db, 'family-1', {
      status: 'pending',
      limit: 50,
      now: new Date('2026-12-05T00:00:00Z'),
    });
    expect(page).toEqual({ items: [], total: 0, pendingCount: 0 });
  });
});
