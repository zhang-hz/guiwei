/**
 * 回收站柜子/收纳盒到期清理集成测试（L2，真实数据库）。
 *
 * 覆盖 spaces-trash：软删满 30 天的柜子/收纳盒物理删除（柜体级联格位/结构修订）；
 * 被 RESTRICT 外键阻塞的行跳过并计数、绝不强删；未到期回收站项保留；
 * 柜体封面 file_refs 经解除端口释放并软删文件；重复执行幂等。
 *
 * 由 `ops test --profile db` 收集（集成波全量执行）；本文件不连接开发/公网数据库。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { SystemTx } from '../../src/db/uow.js';
import { createUnitOfWork } from '../../src/db/uow.js';
import {
  lockFileRow,
  releaseFileRef,
  softDeleteFileIfUnreferenced,
} from '../../src/modules/media/repository.js';
import {
  purgeSpacesTrashBatchInTransaction,
  type SpacesTrashFileReleasePort,
} from '../../src/modules/spaces/trash-cleanup.js';
import type { FamilyFixture } from '../support/database-fixture.js';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture.js';

let pool: Pool;

/** 相对现在的小时偏移时刻。 */
function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1_000);
}

/** 在系统事务内执行回调。 */
async function runSystem<T>(work: (tx: SystemTx) => Promise<T>): Promise<T> {
  return createUnitOfWork({ pool }).runSystem({ requestId: 'spaces-trash-test' }, work);
}

/** 文件引用解除端口（与 worker 组合根等价：media releaseRef + 无引用软删）。 */
const fileReleasePort: SpacesTrashFileReleasePort = {
  async release(tx, fileId, ownerType, ownerId) {
    await lockFileRow(tx, fileId);
    await releaseFileRef(tx, fileId, ownerType, ownerId);
    return softDeleteFileIfUnreferenced(tx, fileId);
  },
};

/** 测试上下文：家庭、房间。 */
interface Fixture extends FamilyFixture {
  readonly roomId: string;
}

/** 创建家庭 + 房间。 */
async function createFixture(): Promise<Fixture> {
  const family = await createFamilyFixture(pool);
  const roomId = randomUUID();
  await pool.query('INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, $3)', [
    roomId,
    family.familyId,
    '测试房间',
  ]);
  return { ...family, roomId };
}

/** 插入柜子（可指定软删时刻）。 */
async function insertCabinet(fixture: Fixture, deletedHoursAgo: number | null): Promise<string> {
  const cabinetId = randomUUID();
  await pool.query(
    `INSERT INTO cabinets
       (id, family_id, room_id, name, template, structure, deleted_at)
     VALUES ($1, $2, $3, '回收站柜子', 'custom', '{}'::jsonb, $4)`,
    [cabinetId, fixture.familyId, fixture.roomId, deletedHoursAgo === null ? null : hoursFromNow(-deletedHoursAgo)],
  );
  return cabinetId;
}

/** 插入收纳盒（可指定软删时刻）。 */
async function insertContainer(
  fixture: Fixture,
  cabinetId: string,
  deletedHoursAgo: number | null,
): Promise<string> {
  const containerId = randomUUID();
  await pool.query(
    `INSERT INTO containers
       (id, family_id, cabinet_id, kind, name, deleted_at)
     VALUES ($1, $2, $3, 'box', '回收站收纳盒', $4)`,
    [
      containerId,
      fixture.familyId,
      cabinetId,
      deletedHoursAgo === null ? null : hoursFromNow(-deletedHoursAgo),
    ],
  );
  return containerId;
}

/** 向柜子/格位挂一个仍存活的物品（制造 RESTRICT 阻塞）。 */
async function insertBlockingItem(input: {
  readonly familyId: string;
  readonly cabinetId?: string;
  readonly containerId?: string;
  readonly cellId?: string;
}): Promise<string> {
  const itemId = randomUUID();
  await pool.query(
    `INSERT INTO items (id, family_id, name, cabinet_id, cell_id, container_id)
     VALUES ($1, $2, '阻塞物品', $3, $4, $5)`,
    [
      itemId,
      input.familyId,
      input.cabinetId ?? null,
      input.cellId ?? null,
      input.containerId ?? null,
    ],
  );
  return itemId;
}

/** 行是否仍存在。 */
async function exists(table: 'cabinets' | 'containers', id: string): Promise<boolean> {
  const result = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
  return result.rows.length > 0;
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
});

afterAll(async () => {
  await closeTestPool(pool);
});

beforeEach(async () => {
  // 用例间共享同一 schema：清空身份链（CASCADE 级联清理家庭/柜子/收纳盒/物品/文件/审计），
  // 避免前一个用例留下的到期回收站候选影响本用例的批次数/阻塞计数。
  await pool.query('TRUNCATE users, families RESTART IDENTITY CASCADE');
});

describe('spaces-trash 到期清理', () => {
  it('删除到期柜子/收纳盒；未到期与未删除项保留', async () => {
    const fixture = await createFixture();
    const dueCabinet = await insertCabinet(fixture, 24 * 31);
    const freshCabinet = await insertCabinet(fixture, 24 * 2);
    const liveCabinet = await insertCabinet(fixture, null);
    const dueContainer = await insertContainer(fixture, dueCabinet, 24 * 40);
    const freshContainer = await insertContainer(fixture, freshCabinet, 24 * 3);

    const result = await runSystem((tx) =>
      purgeSpacesTrashBatchInTransaction(tx, new Date(), 10, {
        retentionDays: 30,
        files: fileReleasePort,
      }),
    );
    expect(result).toMatchObject({ purgedCabinets: 1, purgedContainers: 1, skippedBlocked: 0 });
    expect(await exists('cabinets', dueCabinet)).toBe(false);
    expect(await exists('containers', dueContainer)).toBe(false);
    expect(await exists('cabinets', freshCabinet)).toBe(true);
    expect(await exists('cabinets', liveCabinet)).toBe(true);
    expect(await exists('containers', freshContainer)).toBe(true);
    // 审计写入且 entity_id 指向被删行。
    const audits = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'spaces.trash.purge' AND entity_id IN ($1, $2)`,
      [dueCabinet, dueContainer],
    );
    expect(Number(audits.rows[0]?.count ?? '0')).toBe(2);
  });

  it('被 RESTRICT 引用阻塞的柜子/收纳盒跳过并计数，绝不强删', async () => {
    const fixture = await createFixture();
    const blockedCabinet = await insertCabinet(fixture, 24 * 40);
    const blockedContainer = await insertContainer(fixture, blockedCabinet, 24 * 40);
    await insertBlockingItem({ familyId: fixture.familyId, containerId: blockedContainer });

    const result = await runSystem((tx) =>
      purgeSpacesTrashBatchInTransaction(tx, new Date(), 10, { retentionDays: 30 }),
    );
    expect(result.purgedCabinets).toBe(0);
    expect(result.purgedContainers).toBe(0);
    expect(result.skippedBlocked).toBe(2);
    expect(await exists('cabinets', blockedCabinet)).toBe(true);
    expect(await exists('containers', blockedContainer)).toBe(true);
  });

  it('柜体封面 file_refs 经解除端口释放，文件无引用后软删', async () => {
    const fixture = await createFixture();
    const cabinetId = await insertCabinet(fixture, 24 * 40);
    const fileId = randomUUID();
    await pool.query(
      `INSERT INTO files
         (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state, source, committed_at)
       VALUES ($1, $2, $3, $4, 'image/jpeg', '封面.jpg', 128, 'item_photo', 'committed', 'api', now())`,
      [
        fileId,
        fixture.familyId,
        `objects/aa/bb/${randomUUID().replaceAll('-', '')}.bin`,
        Buffer.from(randomUUID().replaceAll('-', ''), 'hex'),
      ],
    );
    await pool.query(
      `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
       VALUES ($1, 'cabinet', $2, NULL)`,
      [fileId, cabinetId],
    );

    const result = await runSystem((tx) =>
      purgeSpacesTrashBatchInTransaction(tx, new Date(), 10, {
        retentionDays: 30,
        files: fileReleasePort,
      }),
    );
    expect(result.purgedCabinets).toBe(1);
    expect(await exists('cabinets', cabinetId)).toBe(false);
    const refs = await pool.query('SELECT 1 FROM file_refs WHERE file_id = $1', [fileId]);
    expect(refs.rows).toHaveLength(0);
    const file = await pool.query<{ state: string }>('SELECT state FROM files WHERE id = $1', [fileId]);
    expect(file.rows[0]?.state).toBe('deleted');
  });

  it('未装配文件解除端口时带封面引用的柜子按阻塞跳过（不强删、不悬空引用）', async () => {
    const fixture = await createFixture();
    const cabinetId = await insertCabinet(fixture, 24 * 40);
    const fileId = randomUUID();
    await pool.query(
      `INSERT INTO files
         (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state, source, committed_at)
       VALUES ($1, $2, $3, $4, 'image/jpeg', '封面.jpg', 128, 'item_photo', 'committed', 'api', now())`,
      [
        fileId,
        fixture.familyId,
        `objects/aa/bb/${randomUUID().replaceAll('-', '')}.bin`,
        Buffer.from(randomUUID().replaceAll('-', ''), 'hex'),
      ],
    );
    await pool.query(
      `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
       VALUES ($1, 'cabinet', $2, NULL)`,
      [fileId, cabinetId],
    );
    const result = await runSystem((tx) =>
      purgeSpacesTrashBatchInTransaction(tx, new Date(), 10, { retentionDays: 30 }),
    );
    expect(result).toMatchObject({ purgedCabinets: 0, skippedBlocked: 1 });
    expect(await exists('cabinets', cabinetId)).toBe(true);
    const refs = await pool.query('SELECT 1 FROM file_refs WHERE file_id = $1', [fileId]);
    expect(refs.rows).toHaveLength(1);
  });

  it('分批：单批上限命中时 hasMore=true，循环后可清空', async () => {
    const fixture = await createFixture();
    await insertCabinet(fixture, 24 * 40);
    await insertCabinet(fixture, 24 * 41);
    const first = await runSystem((tx) =>
      purgeSpacesTrashBatchInTransaction(tx, new Date(), 1, {
        retentionDays: 30,
        files: fileReleasePort,
      }),
    );
    expect(first).toMatchObject({ purgedCabinets: 1, hasMore: true });
    const second = await runSystem((tx) =>
      purgeSpacesTrashBatchInTransaction(tx, new Date(), 1, {
        retentionDays: 30,
        files: fileReleasePort,
      }),
    );
    expect(second).toMatchObject({ purgedCabinets: 1, hasMore: false });
  });
});
