/**
 * 标签域并发集成测试（真实数据库 + 真实服务事务）。
 *
 * 职责：对设计 §5.7 要求的并发组合做真实竞态验证，断言「不 500、无悬空绑定、无 active 码无绑定、
 * 单实体单开放绑定」等不变量；覆盖：
 * 1. transfer × transfer（同一目标实体）→ 唯一索引兜底映射 409，不冒泡 500；
 * 2. transfer × 目标实体硬删（purge）；
 * 3. transfer × 来源实体硬删；
 * 4. issue × 实体硬删；
 * 5. 同实体重复并发发码 → 恰一个成功、另一个 409 `CODE_ALREADY_BOUND`；
 * 6. 批量记录写 × 退役（记录侧不 500，记录与码状态一致）；
 * 7. transfer × 目标实体软删（软删不触发码退役，转移必须拒绝或先完成）。
 *
 * 边界：不验证 UI 表现；不模拟网络超时；并发用 `Promise.allSettled` 在同一进程真实并行发起。
 * 测试库单进程串行，因此这里的并发是数据库层面的两个连接真实竞态。
 *
 * 依据：设计 §5.7（锁序与并发）、AC5；实现红队 P2-1/P2-2（4 类并发测试缺口）。
 */

import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LabelDomainError } from '../../src/modules/labels/errors';
import { closeTestPool, prepareMigratedDatabase } from '../support/database-fixture';
import { createLabelTestContext, testMeta, type LabelTestContext } from '../support/label-fixtures';

let pool: Pool;
let context: LabelTestContext;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  context = await createLabelTestContext(pool);
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 创建物品并返回 id。 */
async function createItem(name: string): Promise<string> {
  const result = (await context.items.create(
    context.scope,
    { name, quantity: 1, placement: { inbox: true } } as never,
    testMeta(`create-${randomUUID().slice(0, 8)}`),
  )) as { item: { id: string } };
  return result.item.id;
}

/** 读取实体当前码 id。 */
async function currentCodeId(entityId: string): Promise<string> {
  const page = await context.codes.list(context.scope, { entityType: 'item', entityId, limit: 1 });
  const codeId = page.items[0]?.code?.id;
  if (codeId === undefined) throw new Error('实体无码');
  return codeId;
}

/** 并发结果归类：成功 / 领域错误码 / 非领域错误（视为缺陷）。 */
type RaceOutcome =
  | { readonly kind: 'ok'; readonly value: unknown }
  | { readonly kind: 'domain'; readonly code: string; readonly message: string }
  | { readonly kind: 'unexpected'; readonly error: unknown };

/** 把 Promise 结果归类为 {@link RaceOutcome}。 */
async function settleOne(promise: Promise<unknown>): Promise<RaceOutcome> {
  try {
    return { kind: 'ok', value: await promise };
  } catch (error) {
    if (error instanceof LabelDomainError) {
      return { kind: 'domain', code: error.code, message: error.message };
    }
    return { kind: 'unexpected', error };
  }
}

/** 断言没有非领域错误（500/原始 PG 错误）冒泡。 */
function assertNoUnexpected(outcomes: readonly RaceOutcome[]): void {
  const unexpected = outcomes.filter((item) => item.kind === 'unexpected');
  expect(unexpected, JSON.stringify(unexpected.map((item) => String((item as { error: unknown }).error)))).toEqual([]);
}

/** 校验标签域核心不变量（对应 reconcile 07b/07e 语义）。 */
async function assertLabelInvariants(familyId: string): Promise<void> {
  const result = await pool.query<{
    active_without_open: string;
    open_non_active: string;
    open_missing_entity: string;
    duplicated_open_entity: string;
  }>(
    `WITH open_binding AS (
       SELECT b.code_id, b.entity_type, b.entity_id
         FROM code_bindings b
        WHERE b.family_id = $1 AND b.unbound_at IS NULL
     )
     SELECT
       (SELECT count(*)::text FROM codes c
         WHERE c.family_id = $1 AND c.state = 'active'
           AND NOT EXISTS (SELECT 1 FROM open_binding o WHERE o.code_id = c.id)) AS active_without_open,
       (SELECT count(*)::text FROM open_binding o
          JOIN codes c ON c.id = o.code_id
         WHERE c.state <> 'active') AS open_non_active,
       (SELECT count(*)::text FROM open_binding o
         WHERE (o.entity_type = 'item' AND NOT EXISTS (SELECT 1 FROM items i WHERE i.id = o.entity_id))
            OR (o.entity_type = 'container' AND NOT EXISTS (SELECT 1 FROM containers x WHERE x.id = o.entity_id))) AS open_missing_entity,
       (SELECT count(*)::text FROM (
          SELECT 1 FROM open_binding GROUP BY entity_type, entity_id HAVING count(*) > 1
        ) duplicated) AS duplicated_open_entity`,
    [familyId],
  );
  expect(result.rows[0]).toEqual({
    active_without_open: '0',
    open_non_active: '0',
    open_missing_entity: '0',
    duplicated_open_entity: '0',
  });
  // 命名空间计数器必须大于等于该家庭/类型已用最大 serial + 1（只增不回绕）。
  const counters = await pool.query<{ next_item_serial: number; next_container_serial: number; item_max: number; container_max: number }>(
    `SELECT ns.next_item_serial,
            ns.next_container_serial,
            COALESCE((SELECT max(c.serial) FROM codes c WHERE c.family_id = ns.family_id AND c.type = 1), 0) AS item_max,
            COALESCE((SELECT max(c.serial) FROM codes c WHERE c.family_id = ns.family_id AND c.type = 2), 0) AS container_max
       FROM code_namespaces ns WHERE ns.family_id = $1`,
    [familyId],
  );
  const row = counters.rows[0];
  if (row === undefined) throw new Error('命名空间缺失');
  expect(row.next_item_serial).toBeGreaterThan(row.item_max);
  expect(row.next_container_serial).toBeGreaterThan(row.container_max);
}

describe('标签域并发（AC5 / §5.7）', () => {
  it('transfer × transfer（同一目标）：唯一冲突映射 409，不 500，目标仅一个开放绑定', async () => {
    const sourceA = await createItem('并发转移源A');
    const sourceB = await createItem('并发转移源B');
    const target = await createItem('并发转移目标');
    const codeA = await currentCodeId(sourceA);
    const codeB = await currentCodeId(sourceB);
    // 目标先退役旧码，制造「目标无码」的竞态窗口。
    await context.codes.retire(context.scope, await currentCodeId(target), { reason: 'manual' }, testMeta());

    const outcomes = await Promise.all([
      settleOne(context.codes.transfer(context.scope, codeA, { entityType: 'item', entityId: target }, testMeta())),
      settleOne(context.codes.transfer(context.scope, codeB, { entityType: 'item', entityId: target }, testMeta())),
    ]);
    assertNoUnexpected(outcomes);
    const succeeded = outcomes.filter((item) => item.kind === 'ok').length;
    expect(succeeded).toBeGreaterThanOrEqual(1);
    for (const outcome of outcomes) {
      if (outcome.kind === 'domain') expect(outcome.code).toBe('CODE_INCONSISTENT');
    }
    const openBindings = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM code_bindings
        WHERE family_id = $1 AND entity_type = 'item' AND entity_id = $2 AND unbound_at IS NULL`,
      [context.family.familyId, target],
    );
    expect(Number(openBindings.rows[0]?.count)).toBe(1);
    await assertLabelInvariants(context.family.familyId);
  }, 60_000);

  it('transfer × 目标实体硬删：不 500，无悬空绑定', async () => {
    const source = await createItem('硬删竞态源');
    const target = await createItem('硬删竞态目标');
    const sourceCode = await currentCodeId(source);

    const outcomes = await Promise.all([
      settleOne(context.codes.transfer(context.scope, sourceCode, { entityType: 'item', entityId: target }, testMeta())),
      pool.query('DELETE FROM items WHERE id = $1', [target]).then(
        () => ({ kind: 'ok', value: 'purged' }) as RaceOutcome,
        (error: unknown) => ({ kind: 'unexpected', error }) as RaceOutcome,
      ),
    ]);
    assertNoUnexpected(outcomes);
    const transferOutcome = outcomes[0]!;
    if (transferOutcome.kind === 'domain') {
      expect(['NOT_FOUND', 'CODE_INCONSISTENT', 'CODE_RETIRED']).toContain(transferOutcome.code);
    }
    // 目标实体必已删除；该码按「转移成功后被 purge 退役」或「转移失败仍绑来源」两种合法终态之一。
    const targetExists = await pool.query('SELECT 1 FROM items WHERE id = $1', [target]);
    expect(targetExists.rowCount).toBe(0);
    const code = await pool.query<{ state: string; entity_id: string | null }>(
      `SELECT c.state, b.entity_id
         FROM codes c
         LEFT JOIN code_bindings b ON b.code_id = c.id AND b.unbound_at IS NULL
        WHERE c.id = $1`,
      [sourceCode],
    );
    const row = code.rows[0]!;
    if (transferOutcome.kind === 'ok') {
      expect(row.state).toBe('retired');
      expect(row.entity_id).toBeNull();
    } else {
      expect(row.state).toBe('active');
      expect(row.entity_id).toBe(source);
    }
    await assertLabelInvariants(context.family.familyId);
  }, 60_000);

  it('transfer × 来源实体硬删：不 500，码不悬空', async () => {
    const source = await createItem('来源硬删源');
    const target = await createItem('来源硬删目标');
    const sourceCode = await currentCodeId(source);
    const outcomes = await Promise.all([
      settleOne(context.codes.transfer(context.scope, sourceCode, { entityType: 'item', entityId: target }, testMeta())),
      pool.query('DELETE FROM items WHERE id = $1', [source]).then(
        () => ({ kind: 'ok', value: 'purged' }) as RaceOutcome,
        (error: unknown) => ({ kind: 'unexpected', error }) as RaceOutcome,
      ),
    ]);
    assertNoUnexpected(outcomes);
    const transferOutcome = outcomes[0]!;
    if (transferOutcome.kind === 'domain') {
      expect(['CODE_RETIRED', 'CODE_INCONSISTENT', 'CODE_NOT_FOUND', 'NOT_FOUND']).toContain(transferOutcome.code);
    }
    await assertLabelInvariants(context.family.familyId);
  }, 60_000);

  it('issue × 实体硬删：不 500，无「码 active 但绑定指向已删实体」', async () => {
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '发码竞态物品', 1, '件')`,
      [itemId, context.family.familyId],
    );
    const outcomes = await Promise.all([
      settleOne(context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta())),
      pool.query('DELETE FROM items WHERE id = $1', [itemId]).then(
        () => ({ kind: 'ok', value: 'purged' }) as RaceOutcome,
        (error: unknown) => ({ kind: 'unexpected', error }) as RaceOutcome,
      ),
    ]);
    assertNoUnexpected(outcomes);
    const issueOutcome = outcomes[0]!;
    if (issueOutcome.kind === 'domain') {
      expect(['NOT_FOUND', 'CODE_ALREADY_BOUND']).toContain(issueOutcome.code);
    }
    const itemExists = await pool.query('SELECT 1 FROM items WHERE id = $1', [itemId]);
    expect(itemExists.rowCount).toBe(0);
    await assertLabelInvariants(context.family.familyId);
  }, 60_000);

  it('同实体并发发码：恰一个成功、另一个 409 CODE_ALREADY_BOUND', async () => {
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '双发码物品', 1, '件')`,
      [itemId, context.family.familyId],
    );
    const outcomes = await Promise.all([
      settleOne(context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta())),
      settleOne(context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta())),
    ]);
    assertNoUnexpected(outcomes);
    const succeeded = outcomes.filter((item) => item.kind === 'ok');
    const rejected = outcomes.filter((item) => item.kind === 'domain') as Extract<RaceOutcome, { kind: 'domain' }>[];
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.code).toBe('CODE_ALREADY_BOUND');
    const openBindings = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM code_bindings
        WHERE family_id = $1 AND entity_type = 'item' AND entity_id = $2 AND unbound_at IS NULL`,
      [context.family.familyId, itemId],
    );
    expect(Number(openBindings.rows[0]?.count)).toBe(1);
    await assertLabelInvariants(context.family.familyId);
  }, 60_000);

  it('批量记录写 × 退役：记录不 500、码状态与记录一致', async () => {
    const itemId = await createItem('记录竞态物品');
    const codeId = await currentCodeId(itemId);
    const rendered = await context.renders.renderPng(context.scope, codeId, { scale: 1 });
    const outcomes = await Promise.all([
      settleOne(
        context.prints.create(
          context.scope,
          { action: 'exported', variant: 'png_1x', items: [{ codeId, renderKey: rendered.renderKey }] },
          testMeta(),
        ),
      ),
      settleOne(context.codes.retire(context.scope, codeId, { reason: 'manual' }, testMeta())),
    ]);
    assertNoUnexpected(outcomes);
    const recordOutcome = outcomes[0]!;
    if (recordOutcome.kind === 'domain') {
      expect(['CODE_RETIRED', 'LABEL_RENDER_KEY_STALE', 'CODE_INCONSISTENT']).toContain(recordOutcome.code);
    } else {
      // 记录先提交后退役：历史记录保留（只追加），码最终 retired。
      expect(recordOutcome.kind).toBe('ok');
    }
    const retireOutcome = outcomes[1]!;
    expect(retireOutcome.kind).toBe('ok');
    const code = await pool.query<{ state: string }>('SELECT state FROM codes WHERE id = $1', [codeId]);
    expect(code.rows[0]?.state).toBe('retired');
    const printsAfter = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM label_prints WHERE code_id = $1',
      [codeId],
    );
    expect(Number(printsAfter.rows[0]?.count)).toBe(recordOutcome.kind === 'ok' ? 1 : 0);
    await assertLabelInvariants(context.family.familyId);
  }, 60_000);

  it('transfer × 目标软删：软删不触发码退役，转移拒绝或原子完成，不 500', async () => {
    const source = await createItem('软删竞态源');
    const target = await createItem('软删竞态目标');
    const sourceCode = await currentCodeId(source);
    const outcomes = await Promise.all([
      settleOne(context.codes.transfer(context.scope, sourceCode, { entityType: 'item', entityId: target }, testMeta())),
      pool.query('UPDATE items SET deleted_at = now() WHERE id = $1', [target]).then(
        () => ({ kind: 'ok', value: 'soft-deleted' }) as RaceOutcome,
        (error: unknown) => ({ kind: 'unexpected', error }) as RaceOutcome,
      ),
    ]);
    assertNoUnexpected(outcomes);
    const transferOutcome = outcomes[0]!;
    if (transferOutcome.kind === 'domain') {
      expect(['NOT_FOUND', 'CODE_INCONSISTENT']).toContain(transferOutcome.code);
    }
    const code = await pool.query<{ state: string }>('SELECT state FROM codes WHERE id = $1', [sourceCode]);
    if (transferOutcome.kind === 'ok') {
      // 软删实体上的码保持 active（设计：软删不触发退役；由回收站恢复后继续使用）。
      expect(code.rows[0]?.state).toBe('active');
    } else {
      expect(code.rows[0]?.state).toBe('active');
    }
    await assertLabelInvariants(context.family.familyId);
  }, 60_000);
});
