import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeTestPool, prepareMigratedDatabase } from '../support/database-fixture';
import { formatLabelCode } from '@guiwei/shared';

import { createLabelTestContext, testMeta, type LabelTestContext } from '../support/label-fixtures';

/**
 * 标签码生命周期集成测试（真实数据库）。
 *
 * 覆盖：创建即发码（物品/拆分/收纳盒/命名空间）、补发码幂等与 409、resolve 四种结果与跨家庭 404、
 * 退役幂等与终态、转移原子性（目标旧码同事务退役/重复幂等/类型不符/自转移）、
 * 硬删触发器（码退役+绑定关闭+历史保留）、软删保持 active、并发发码唯一性、审计写入。
 *
 * 依据：设计 §5.1–§5.8、§7.4；不变量 L1–L7（reconcile 07a–07g 见 summary 测试）。
 */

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
async function createItem(name: string, quantity = 1): Promise<string> {
  const result = (await context.items.create(
    context.scope,
    { name, quantity, placement: { inbox: true } } as never,
    testMeta(`create-${randomUUID().slice(0, 8)}`),
  )) as { item: { id: string } };
  return result.item.id;
}

/** 创建房间/柜体/格位并返回格位 key。 */
async function createCell(): Promise<string> {
  const room = (await context.spaces.createRoom(context.scope, { name: '标签测试房间' }, testMeta())) as {
    room: { id: string };
  };
  const cabinet = (await context.spaces.createCabinet(
    context.scope,
    { roomId: room.room.id, name: '标签测试柜', template: 'bookshelf' } as never,
    testMeta(),
  )) as { cabinet: { id: string } };
  const scene = (await context.scenes.getScene(context.scope, cabinet.cabinet.id, 'full')) as unknown as {
    body: { cells: { key: string }[] };
  };
  const key = scene.body.cells[0]?.key;
  if (key === undefined) throw new Error('格位夹具缺失');
  return key;
}

/** 读取实体当前实体口径行。 */
async function entityRow(entityType: 'item' | 'container', entityId: string) {
  const page = await context.codes.list(context.scope, { entityType, entityId, limit: 1 });
  const row = page.items[0];
  if (row === undefined) throw new Error('实体行缺失');
  return row;
}

describe('创建即发码', () => {
  it('物品创建同事务发码并绑定（含命名空间/格式）', async () => {
    const itemId = await createItem('发码物品');
    const row = await entityRow('item', itemId);
    expect(row.code).not.toBeNull();
    expect(row.code?.code).toMatch(/^GW-[0-9]{4}-1[0-9]{6}-[0-9]$/u);
    expect(row.printState).toBe('unprinted');
    const namespace = await pool.query<{ prefix: string }>(
      'SELECT prefix FROM code_namespaces WHERE family_id = $1',
      [context.family.familyId],
    );
    expect(row.code?.code.slice(3, 7)).toBe(namespace.rows[0]?.prefix);
    const audit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND action = 'codes.issue' AND summary->>'source' = 'create'`,
      [context.family.familyId],
    );
    expect(Number(audit.rows[0]?.count)).toBeGreaterThan(0);
  });

  it('收纳盒创建即发码（type=2）', async () => {
    const cellKey = await createCell();
    const created = (await context.containers.createInCell(
      context.scope,
      cellKey,
      { kind: 'box', name: '发码收纳盒' } as never,
      testMeta(),
    )) as { container: { id: string } };
    const row = await entityRow('container', created.container.id);
    expect(row.code?.code).toMatch(/^GW-[0-9]{4}-2[0-9]{6}-[0-9]$/u);
    expect(row.locationShort).toContain('标签测试房间 · 标签测试柜 · ');
  });

  it('拆分出的每个新物品逐个发码', async () => {
    const itemId = await createItem('拆分母物品', 3);
    const split = (await context.items.split(
      context.scope,
      itemId,
      { splitCount: 2 } as never,
      1,
      testMeta(),
    )) as { newItems: { id: string }[] };
    expect(split.newItems).toHaveLength(2);
    for (const item of split.newItems) {
      const row = await entityRow('item', item.id);
      expect(row.code).not.toBeNull();
    }
  });

  it('并发发码序列唯一', async () => {
    const created = await Promise.all(Array.from({ length: 8 }, (_, index) => createItem(`并发物品${index}`)));
    const codes = await pool.query<{ code: string; serial: number }>(
      'SELECT code, serial FROM codes WHERE family_id = $1 AND id IN (SELECT code_id FROM code_bindings WHERE entity_id = ANY($2::uuid[]))',
      [context.family.familyId, created],
    );
    expect(codes.rows).toHaveLength(8);
    expect(new Set(codes.rows.map((row) => row.code)).size).toBe(8);
    expect(new Set(codes.rows.map((row) => row.serial)).size).toBe(8);
  });
});

describe('补发码 POST /codes 语义', () => {
  it('为无码实体补发并绑定；重复补发 409 CODE_ALREADY_BOUND；软删实体 404', async () => {
    // 直接插入无码实体（模拟部署/回滚窗口遗留）。
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '窗口遗留物品', 1, '件')`,
      [itemId, context.family.familyId],
    );
    const view = await context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta());
    expect(view.entityId).toBe(itemId);
    expect(view.entityName).toBe('窗口遗留物品');
    await expect(
      context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta()),
    ).rejects.toMatchObject({ code: 'CODE_ALREADY_BOUND' });

    const deletedId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, deleted_at)
       VALUES ($1, $2, '回收站物品', 1, '件', now())`,
      [deletedId, context.family.familyId],
    );
    await expect(
      context.codes.issue(context.scope, { entityType: 'item', entityId: deletedId }, testMeta()),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('并发补发同一实体：仅一次成功，其余 409', async () => {
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '并发补发物品', 1, '件')`,
      [itemId, context.family.familyId],
    );
    const results = await Promise.allSettled([
      context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta('c1')),
      context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta('c2')),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'CODE_ALREADY_BOUND' });
    const bindingCount = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM code_bindings WHERE entity_id = $1 AND unbound_at IS NULL',
      [itemId],
    );
    expect(Number(bindingCount.rows[0]?.count)).toBe(1);
  });
});

describe('resolve 流水线', () => {
  it('物品命中含位置；手输与扫码一致', async () => {
    const cellKey = await createCell();
    const created = (await context.items.create(
      context.scope,
      { name: '扫码物品', placement: { cellKey } } as never,
      testMeta(),
    )) as { item: { id: string } };
    const row = await entityRow('item', created.item.id);
    const code = row.code!.code;
    const byCode = await context.codes.resolve(context.scope, { code });
    expect(byCode.kind).toBe('hit');
    if (byCode.kind !== 'hit') throw new Error('unreachable');
    expect(byCode.item?.id).toBe(created.item.id);
    expect(byCode.location.cellKey).toBe(cellKey);
    expect(byCode.location.path).toContain('标签测试房间');

    const byRaw = await context.codes.resolve(context.scope, {
      raw: `https://guiwei.test/s/${code}`,
    });
    expect(byRaw).toEqual(byCode);
  });

  it('位置短路径用可读格位或盒名，不输出 raw cellKey；待归位为 null', async () => {
    const cellKey = await createCell();
    const placed = (await context.items.create(
      context.scope,
      { name: '格位物品', placement: { cellKey } } as never,
      testMeta(),
    )) as { item: { id: string } };
    const placedRow = await entityRow('item', placed.item.id);
    expect(placedRow.locationShort).toBe('标签测试房间 · 标签测试柜 · 左区 · 第 1 层');
    expect(placedRow.locationShort).not.toContain('cab-');

    const container = (await context.containers.createInCell(
      context.scope,
      cellKey,
      { kind: 'box', name: '定位盒' } as never,
      testMeta(),
    )) as { container: { id: string } };
    const containerRow = await entityRow('container', container.container.id);
    expect(containerRow.locationShort).toBe('标签测试房间 · 标签测试柜 · 左区 · 第 1 层');
    expect(containerRow.locationShort).not.toContain('cab-');

    const boxed = (await context.items.create(
      context.scope,
      { name: '盒内物品', placement: { containerId: container.container.id } } as never,
      testMeta(),
    )) as { item: { id: string } };
    const boxedRow = await entityRow('item', boxed.item.id);
    expect(boxedRow.locationShort).toBe('标签测试房间 · 标签测试柜 · 定位盒');
    expect(boxedRow.locationShort).not.toContain('cab-');

    const inbox = await createItem('待归位物品');
    const inboxRow = await entityRow('item', inbox);
    expect(inboxRow.locationShort).toBeNull();

    const resolved = await context.codes.resolve(context.scope, { code: boxedRow.code!.code });
    expect(resolved.kind).toBe('hit');
    if (resolved.kind !== 'hit') throw new Error('unreachable');
    expect(resolved.location.path).toBe('标签测试房间 · 标签测试柜 · 定位盒');
    expect(resolved.location.path).not.toContain('cab-');
  });

  it('收纳盒命中含件数/柜体', async () => {
    const cellKey = await createCell();
    const created = (await context.containers.createInCell(
      context.scope,
      cellKey,
      { kind: 'box', name: '扫码盒' } as never,
      testMeta(),
    )) as { container: { id: string } };
    await context.items.create(
      context.scope,
      { name: '盒内物品', placement: { containerId: created.container.id } } as never,
      testMeta(),
    );
    const row = await entityRow('container', created.container.id);
    const resolved = await context.codes.resolve(context.scope, { code: row.code!.code });
    expect(resolved.kind).toBe('hit');
    if (resolved.kind !== 'hit') throw new Error('unreachable');
    expect(resolved.container?.id).toBe(created.container.id);
    expect(resolved.container?.itemCount).toBe(1);
    expect(resolved.location.cabinetName).toBe('标签测试柜');
  });

  it('unknown / 校验位失败 / 非本家庭 404 / retired', async () => {
    const unknownCode = formatLabelCode('9999', 1, 999_999);
    const unknown = await context.codes.resolve(context.scope, { code: unknownCode });
    expect(unknown.kind).toBe('unknown');
    const badCheck = `${unknownCode.slice(0, -1)}${unknownCode.endsWith('0') ? '1' : '0'}`;
    await expect(context.codes.resolve(context.scope, { code: badCheck })).rejects.toMatchObject({
      code: 'CODE_CHECKSUM_FAILED',
    });
    await expect(context.codes.resolve(context.scope, { raw: 'https://evil.test/s/GW-9999-1000001-0' })).rejects.toMatchObject({
      code: 'CODE_INVALID',
    });

    // 跨家庭：本家庭的码在另一家庭 scope 下返回 404（统一文案，不泄露存在性）。
    const ownCode = (await entityRow('item', await createItem('跨家庭码物品'))).code!;
    const otherFamilyQuery = await pool.query<{ user_id: string; member_id: string }>(
      `INSERT INTO users (id, login_id, display_name) VALUES (gen_random_uuid(), $1, '另一用户') RETURNING id AS user_id`,
      [`other-${randomUUID().slice(0, 8)}`],
    );
    const otherUserId = otherFamilyQuery.rows[0]!.user_id;
    const otherFamily = await pool.query<{ id: string }>(
      `INSERT INTO families (id, name, owner_user_id) VALUES (gen_random_uuid(), '另一家庭', $1) RETURNING id`,
      [otherUserId],
    );
    const otherFamilyId = otherFamily.rows[0]!.id;
    const otherMember = await pool.query<{ id: string }>(
      `INSERT INTO family_members (id, family_id, user_id, role) VALUES (gen_random_uuid(), $1, $2, 'owner') RETURNING id`,
      [otherFamilyId, otherUserId],
    );
    await expect(
      context.codes.resolve(
        {
          familyId: otherFamilyId,
          userId: otherUserId,
          memberId: otherMember.rows[0]!.id,
          role: 'owner',
        },
        { code: ownCode.code },
      ),
    ).rejects.toMatchObject({ code: 'CODE_NOT_FOUND' });

    const itemId = await createItem('退役扫码物品');
    const row = await entityRow('item', itemId);
    await context.codes.retire(context.scope, row.code!.id, { reason: 'manual' }, testMeta());
    const retired = await context.codes.resolve(context.scope, { code: row.code!.code });
    expect(retired.kind).toBe('retired');
    if (retired.kind !== 'retired') throw new Error('unreachable');
    expect(retired.retiredReason).toBe('manual');
  });

  it('软删实体 resolve 返回 target_deleted（物品与收纳盒）', async () => {
    const itemId = await createItem('软删物品');
    const itemRow = await entityRow('item', itemId);
    await pool.query('UPDATE items SET deleted_at = now() WHERE id = $1', [itemId]);
    const deletedItem = await context.codes.resolve(context.scope, { code: itemRow.code!.code });
    expect(deletedItem.kind).toBe('target_deleted');
    if (deletedItem.kind === 'target_deleted') expect(deletedItem.restoreAvailable).toBe(true);

    const cellKey = await createCell();
    const created = (await context.containers.createInCell(
      context.scope,
      cellKey,
      { kind: 'box', name: '软删盒' } as never,
      testMeta(),
    )) as { container: { id: string } };
    const containerRow = await entityRow('container', created.container.id);
    await pool.query('UPDATE containers SET deleted_at = now() WHERE id = $1', [created.container.id]);
    const deletedContainer = await context.codes.resolve(context.scope, { code: containerRow.code!.code });
    expect(deletedContainer.kind).toBe('target_deleted');
  });
});

describe('退役', () => {
  it('关闭绑定、终态、重复退役幂等且不重复审计', async () => {
    const itemId = await createItem('退役物品');
    const row = await entityRow('item', itemId);
    const codeId = row.code!.id;
    const retired = await context.codes.retire(context.scope, codeId, { reason: 'label_damaged' }, testMeta());
    expect(retired.state).toBe('retired');
    expect(retired.retiredReason).toBe('label_damaged');
    const binding = await pool.query<{ unbound_at: Date | null; close_reason: string | null }>(
      'SELECT unbound_at, close_reason FROM code_bindings WHERE code_id = $1',
      [codeId],
    );
    expect(binding.rows[0]?.close_reason).toBe('retired');
    expect(binding.rows[0]?.unbound_at).not.toBeNull();

    const retry = await context.codes.retire(context.scope, codeId, { reason: 'manual' }, testMeta());
    expect(retry.state).toBe('retired');
    const audits = await pool.query<{ count: string; summary: { reason: string } }>(
      `SELECT count(*)::text AS count, max(summary::text)::jsonb AS summary FROM audit_logs
        WHERE family_id = $1 AND action = 'codes.retire' AND entity_id = $2`,
      [context.family.familyId, codeId],
    );
    expect(Number(audits.rows[0]?.count)).toBe(1);
    expect(audits.rows[0]?.summary.reason).toBe('label_damaged');
  });
});

describe('转移', () => {
  it('单事务换绑：来源无码、目标有码、目标旧码 retired/replaced_by_transfer、两条审计', async () => {
    const fromId = await createItem('转移来源');
    const toId = await createItem('转移目标');
    const fromRow = await entityRow('item', fromId);
    const toRow = await entityRow('item', toId);
    const response = await context.codes.transfer(
      context.scope,
      fromRow.code!.id,
      { entityType: 'item', entityId: toId },
      testMeta(),
    );
    expect(response.code.entityId).toBe(toId);
    expect(response.from.entityId).toBe(fromId);
    expect(response.to.entityId).toBe(toId);
    expect(response.replaced?.codeId).toBe(toRow.code!.id);
    expect(response.replaced?.retiredAt).toBeTruthy();

    const fromAfter = await entityRow('item', fromId);
    expect(fromAfter.code).toBeNull();
    expect(fromAfter.printState).toBe('noCode');
    const toAfter = await entityRow('item', toId);
    expect(toAfter.code?.id).toBe(fromRow.code!.id);

    const oldCode = await pool.query<{ state: string; retired_reason: string }>(
      'SELECT state, retired_reason FROM codes WHERE id = $1',
      [toRow.code!.id],
    );
    expect(oldCode.rows[0]).toMatchObject({ state: 'retired', retired_reason: 'replaced_by_transfer' });

    const audits = await pool.query<{ action: string; count: string }>(
      `SELECT action, count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND entity_id = ANY($2::uuid[]) GROUP BY action`,
      [context.family.familyId, [fromRow.code!.id, toRow.code!.id]],
    );
    const byAction = new Map(audits.rows.map((row) => [row.action, Number(row.count)]));
    expect(byAction.get('codes.transfer')).toBe(1);
    expect(byAction.get('codes.retire')).toBe(1);

    // 历史绑定保留：来源绑定 closed(transferred)，目标两条绑定。
    const bindings = await pool.query<{ close_reason: string | null }>(
      'SELECT close_reason FROM code_bindings WHERE code_id = $1 ORDER BY bound_at',
      [fromRow.code!.id],
    );
    expect(bindings.rows.map((row) => row.close_reason)).toEqual(['transferred', null]);
  });

  it('重复提交幂等（目标已绑本码 → idempotent=true，不写新绑定）', async () => {
    const fromId = await createItem('幂等来源');
    const toId = await createItem('幂等目标');
    const fromRow = await entityRow('item', fromId);
    await context.codes.transfer(context.scope, fromRow.code!.id, { entityType: 'item', entityId: toId }, testMeta());
    const repeat = await context.codes.transfer(
      context.scope,
      fromRow.code!.id,
      { entityType: 'item', entityId: toId },
      testMeta(),
    );
    expect(repeat.idempotent).toBe(true);
    expect(repeat.replaced).toBeNull();
    const bindings = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM code_bindings WHERE code_id = $1',
      [fromRow.code!.id],
    );
    expect(Number(bindings.rows[0]?.count)).toBe(2);
  });

  it('类型不符 422、自转移幂等、已退役转移 409', async () => {
    const itemId = await createItem('类型转移物品');
    const row = await entityRow('item', itemId);
    const cellKey = await createCell();
    const container = (await context.containers.createInCell(
      context.scope,
      cellKey,
      { kind: 'box', name: '类型转移盒' } as never,
      testMeta(),
    )) as { container: { id: string } };
    await expect(
      context.codes.transfer(
        context.scope,
        row.code!.id,
        { entityType: 'container', entityId: container.container.id },
        testMeta(),
      ),
    ).rejects.toMatchObject({ code: 'CODE_TYPE_MISMATCH' });

    // 自转移（目标=当前绑定实体）与重复提交在服务端不可区分：按幂等 200 处理，不写、不审计。
    const auditBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND entity_id = $2 AND action IN ('codes.transfer', 'codes.retire')`,
      [context.family.familyId, row.code!.id],
    );
    const versionBefore = await pool.query<{ version: number }>('SELECT version FROM codes WHERE id = $1', [
      row.code!.id,
    ]);
    const self = await context.codes.transfer(
      context.scope,
      row.code!.id,
      { entityType: 'item', entityId: itemId },
      testMeta(),
    );
    expect(self.idempotent).toBe(true);
    expect(self.replaced).toBeNull();
    const auditAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND entity_id = $2 AND action IN ('codes.transfer', 'codes.retire')`,
      [context.family.familyId, row.code!.id],
    );
    expect(auditAfter.rows[0]?.count).toBe(auditBefore.rows[0]?.count);
    const versionAfter = await pool.query<{ version: number }>('SELECT version FROM codes WHERE id = $1', [
      row.code!.id,
    ]);
    expect(versionAfter.rows[0]?.version).toBe(versionBefore.rows[0]?.version);

    await context.codes.retire(context.scope, row.code!.id, { reason: 'label_lost' }, testMeta());
    const otherId = await createItem('退役转移目标');
    await expect(
      context.codes.transfer(context.scope, row.code!.id, { entityType: 'item', entityId: otherId }, testMeta()),
    ).rejects.toMatchObject({ code: 'CODE_RETIRED' });
  });
});

describe('实体删除触发器', () => {
  it('硬删物品：码 retired(entity_purged)、绑定关闭、历史保留、码行不删', async () => {
    const itemId = await createItem('硬删物品');
    const row = await entityRow('item', itemId);
    const codeId = row.code!.id;
    await pool.query('DELETE FROM items WHERE id = $1', [itemId]);
    const code = await pool.query<{ state: string; retired_reason: string }>(
      'SELECT state, retired_reason FROM codes WHERE id = $1',
      [codeId],
    );
    expect(code.rows[0]).toMatchObject({ state: 'retired', retired_reason: 'entity_purged' });
    const binding = await pool.query<{ close_reason: string | null }>(
      'SELECT close_reason FROM code_bindings WHERE code_id = $1',
      [codeId],
    );
    expect(binding.rows[0]?.close_reason).toBe('entity_purged');
    const codeCount = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM codes WHERE id = $1', [
      codeId,
    ]);
    expect(Number(codeCount.rows[0]?.count)).toBe(1);
  });

  it('硬删收纳盒触发同样语义；软删不触发', async () => {
    const cellKey = await createCell();
    const created = (await context.containers.createInCell(
      context.scope,
      cellKey,
      { kind: 'box', name: '硬删盒' } as never,
      testMeta(),
    )) as { container: { id: string } };
    const row = await entityRow('container', created.container.id);
    await pool.query('UPDATE containers SET deleted_at = now() WHERE id = $1', [created.container.id]);
    const soft = await pool.query<{ state: string }>('SELECT state FROM codes WHERE id = $1', [row.code!.id]);
    expect(soft.rows[0]?.state).toBe('active');
    await pool.query('DELETE FROM containers WHERE id = $1', [created.container.id]);
    const code = await pool.query<{ state: string; retired_reason: string }>(
      'SELECT state, retired_reason FROM codes WHERE id = $1',
      [row.code!.id],
    );
    expect(code.rows[0]).toMatchObject({ state: 'retired', retired_reason: 'entity_purged' });
  });
});
