import { tmpdir } from 'node:os';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { loadConfig } from '../../src/config';
import { JobsService } from '../../src/jobs/service';
import { createMediaServices, type MediaServices } from '../../src/modules/media/services';
import { SpaceService, type SpaceScope } from '../../src/modules/spaces/space-service';
import { ContainerService } from '../../src/modules/spaces/container-service';
import { ItemService, type ItemScope } from '../../src/modules/items/service';
import type { PlacementPort, SearchIndexPort } from '../../src/modules/items/service';
import { createFavoriteItemReader, createItemProjectionReader, type ItemLocationReader } from '../../src/modules/items/projection';
import { createItemLocationReader } from '../../src/modules/spaces/location-reader';
import { ItemTrashCleanup } from '../../src/modules/items/trash-cleanup';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';

/**
 * 物品域冒烟集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：创建（inbox/格位）、位置唯一与待归位派生、列表过滤、If-Match patch、
 * 软删/回收站/恢复/彻底删除、移动（写 item_moves）、拆分数量守恒、收藏、照片上限、
 * 历史投影与搜索索引任务入队。
 */

let pool: Pool;
let uow: UnitOfWork;
let spaces: SpaceService;
let containers: ContainerService;
let items: ItemService;
let media: MediaServices;
let scope: ItemScope;
let spaceScope: SpaceScope;
let enqueued: string[] = [];


/** 测试用位置读取端口：直接读 spaces 表（仅测试代码；生产由 spaces 模块实现端口）。 */
const locationReader: ItemLocationReader = {
  async describeLocation(familyId, target) {
    if (target.cabinetId === null) {
      return { roomId: null, roomName: null, cabinetId: null, cabinetName: null, cellKey: null, containerId: null, pathText: '待归位' };
    }
    const cabinet = await pool.query<{ room_id: string; room_name: string; cabinet_name: string }>(
      `SELECT c.room_id, r.name AS room_name, c.name AS cabinet_name
         FROM cabinets c JOIN rooms r ON r.id = c.room_id
        WHERE c.id = $1 AND c.family_id = $2`,
      [target.cabinetId, familyId],
    );
    const row = cabinet.rows[0]!;
    let cellKey: string | null = null;
    if (target.cellId !== null) {
      const cell = await pool.query<{ cell_key: string }>('SELECT cell_key FROM cells WHERE id = $1', [target.cellId]);
      cellKey = cell.rows[0]?.cell_key ?? null;
    }
    let containerName: string | null = null;
    if (target.containerId !== null) {
      const container = await pool.query<{ name: string }>('SELECT name FROM containers WHERE id = $1', [target.containerId]);
      containerName = container.rows[0]?.name ?? null;
    }
    return {
      roomId: row.room_id,
      roomName: row.room_name,
      cabinetId: target.cabinetId,
      cabinetName: row.cabinet_name,
      cellKey,
      containerId: target.containerId,
      pathText: [row.room_name, row.cabinet_name, cellKey ?? undefined, containerName ?? undefined]
        .filter((part): part is string => part !== undefined)
        .join(' · '),
    };
  },
};

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  spaces = new SpaceService({ uow });
  containers = new ContainerService({ uow });
  const placement: PlacementPort = {
    resolve: (familyId, target) => containers.resolveItemPlacement({ familyId }, target),
  };
  const searchIndex: SearchIndexPort = {
    enqueue: async (_tx, itemId) => {
      enqueued.push(itemId);
    },
  };
  const config = loadConfig(
    {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
      PUBLIC_ORIGIN: 'https://guiwei.test',
      AI_ENABLED: 'false',
      MEDIA_ROOT: tmpdir(),
    } as NodeJS.ProcessEnv,
    'api',
  );
  const jobs = new JobsService({ pool, uow });
  media = createMediaServices({ uow, config: config.media, jobs });
  items = new ItemService({
    uow,
    placement,
    searchIndex,
    location: locationReader,
    photos: {
      attach: async (tx, itemId, fileIds) => {
        for (const fileId of fileIds) await media.media.attach(tx, fileId, 'item', itemId);
      },
      detach: async (tx, itemId, fileIds) => {
        for (const fileId of fileIds) await media.media.release(tx, fileId, 'item', itemId);
      },
      contentUrl: (fileId) => media.access.fileUrl(fileId),
      thumbUrl: (fileId) => media.access.fileUrl(fileId),
    },
  });
  const family = await createFamilyFixture(pool);
  scope = {
    familyId: family.familyId,
    userId: family.userId,
    memberId: family.memberId,
    role: 'owner',
  };
  spaceScope = scope;
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 创建房间+柜体并返回首个格位 key。 */
async function firstCellKey(): Promise<string> {
  const { room } = (await spaces.createRoom(spaceScope, { name: `物品房-${Date.now()}` }, { requestId: 'items-room' })) as {
    room: { id: string };
  };
  const { cabinet } = (await spaces.createCabinet(
    spaceScope,
    { roomId: room.id, name: '物品柜', template: 'custom' } as never,
    { requestId: 'items-cabinet' },
  )) as { cabinet: { id: string } };
  const cells = await pool.query<{ cell_key: string }>(
    'SELECT cell_key FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL ORDER BY cell_key LIMIT 1',
    [cabinet.id],
  );
  return cells.rows[0]!.cell_key;
}

describe('物品域冒烟', () => {
  it('创建 inbox/格位物品、位置唯一、列表过滤与移动', async () => {
    enqueued = [];
    const inbox = (await items.create(
      scope,
      { name: '待归位物品', quantity: 2, unit: '件', placement: { inbox: true } } as never,
      { requestId: 'items-create-inbox' },
    )) as { item: { id: string; cellKey: null; cabinetId: null; version: number } };
    expect(inbox.item.cellKey).toBeNull();
    expect(inbox.item.cabinetId).toBeNull();
    expect(enqueued).toContain(inbox.item.id);

    const cellKey = await firstCellKey();
    const placed = (await items.create(
      scope,
      { name: '格位物品', quantity: 1, unit: '件', placement: { cellKey } } as never,
      { requestId: 'items-create-cell' },
    )) as { item: { id: string; cellKey: string; cabinetId: string; version: number } };
    expect(placed.item.cellKey).toBe(cellKey);
    expect(placed.item.cabinetId).not.toBeNull();

    const inboxList = (await items.list(scope, { inbox: true, sort: 'updatedAt' }, undefined, 50)) as {
      items: Array<{ id: string }>;
    };
    expect(inboxList.items.some((row) => row.id === inbox.item.id)).toBe(true);

    const moved = (await items.move(
      scope,
      placed.item.id,
      { to: { inbox: true } } as never,
      placed.item.version,
      { requestId: 'items-move' },
    )) as { item: { cellKey: null; version: number }; from: { cellKey: string | null } };
    expect(moved.from.cellKey).toBe(cellKey);
    expect(moved.item.cellKey).toBeNull();

    const history = (await items.history(scope, placed.item.id, undefined, 20)) as {
      items: Array<{ type: string }>;
    };
    expect(history.items.map((entry) => entry.type)).toEqual(expect.arrayContaining(['created', 'moved']));
  });

  it('If-Match patch、软删/回收站/恢复/彻底删除', async () => {
    const created = (await items.create(
      scope,
      { name: '可编辑物品', placement: { inbox: true } } as never,
      { requestId: 'items-patch-create' },
    )) as { item: { id: string; version: number } };

    await expect(
      items.patch(scope, created.item.id, { name: '改名' } as never, 999, { requestId: 'items-patch-stale' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const patched = (await items.patch(
      scope,
      created.item.id,
      { name: '改名', status: 'lost' } as never,
      created.item.version,
      { requestId: 'items-patch' },
    )) as { item: { name: string; status: string; version: number } };
    expect(patched.item.name).toBe('改名');
    expect(patched.item.status).toBe('lost');
    expect(patched.item.version).toBe(created.item.version + 1);

    const deleted = (await items.remove(scope, created.item.id, patched.item.version, {
      requestId: 'items-delete',
    })) as { version: number; deletedAt: string };
    expect(deleted.version).toBe(patched.item.version + 1);
    const trash = (await items.list(scope, { trash: true, sort: 'updatedAt' }, undefined, 50)) as {
      items: Array<{ id: string }>;
    };
    expect(trash.items.some((row) => row.id === created.item.id)).toBe(true);

    const restored = (await items.restore(scope, created.item.id, { requestId: 'items-restore' })) as {
      item: { deletedAt: null; version: number };
    };
    expect(restored.item.deletedAt).toBeNull();

    await items.remove(scope, created.item.id, restored.item.version, { requestId: 'items-delete-2' });
    await items.purge(scope, created.item.id, { requestId: 'items-purge' });
    await expect(items.get(scope, created.item.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('拆分数量守恒；非件/个计量物品拒绝拆分', async () => {
    const created = (await items.create(
      scope,
      { name: '袜子', quantity: 5, unit: '件', placement: { inbox: true } } as never,
      { requestId: 'items-split-create' },
    )) as { item: { id: string; version: number } };
    const split = (await items.split(scope, created.item.id, { splitCount: 2 } as never, created.item.version, {
      requestId: 'items-split',
    })) as {
      sourceItem: { quantity: number; version: number };
      newItems: Array<{ quantity: number; splitFromItemId: string | null }>;
    };
    expect(split.sourceItem.quantity).toBe(3);
    expect(split.newItems).toHaveLength(2);
    expect(split.newItems.every((row) => row.quantity === 1 && row.splitFromItemId === created.item.id)).toBe(true);
    expect(split.sourceItem.quantity + split.newItems.length).toBe(5);

    const kgItem = (await items.create(
      scope,
      { name: '面粉', quantity: 3, unit: 'kg', placement: { inbox: true } } as never,
      { requestId: 'items-split-kg' },
    )) as { item: { id: string; version: number } };
    await expect(
      items.split(scope, kgItem.item.id, { splitCount: 1 } as never, kgItem.item.version, { requestId: 'items-split-kg-2' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('收藏切换与照片总量上限（不部分写入）', async () => {
    const created = (await items.create(
      scope,
      { name: '收藏物品', placement: { inbox: true } } as never,
      { requestId: 'items-fav-create' },
    )) as { item: { id: string } };
    const favorite = (await items.setFavorite(scope, created.item.id, true, {
      requestId: 'items-fav',
    })) as { isFavorite: boolean };
    expect(favorite.isFavorite).toBe(true);
    const detail = (await items.get(scope, created.item.id)) as { item: { isFavorite: boolean } };
    expect(detail.item.isFavorite).toBe(true);

    await expect(
      items.addPhotos(scope, created.item.id, Array.from({ length: 11 }, () => crypto.randomUUID()), {
        requestId: 'items-photos-limit',
      }),
    ).rejects.toMatchObject({ code: 'PHOTO_LIMIT_EXCEEDED' });
  });
});

describe('物品域并发与历史分页（Segment 2 L2）', () => {
  it('并行拆分只有一个成功，数量守恒；If-Match 并发 patch 一成一败', async () => {
    const created = (await items.create(
      scope,
      { name: '并发拆分物', quantity: 5, unit: '件', placement: { inbox: true } } as never,
      { requestId: 'items-conc-create' },
    )) as { item: { id: string; version: number } };

    const results = await Promise.allSettled([
      items.split(scope, created.item.id, { splitCount: 1 } as never, created.item.version, { requestId: 'items-conc-split-a' }),
      items.split(scope, created.item.id, { splitCount: 1 } as never, created.item.version, { requestId: 'items-conc-split-b' }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'CONFLICT' });
    const after = (await items.get(scope, created.item.id)) as { item: { quantity: number; version: number } };
    expect(after.item.quantity).toBe(4);

    const patchResults = await Promise.allSettled([
      items.patch(scope, created.item.id, { name: '并发A' } as never, after.item.version, { requestId: 'items-conc-patch-a' }),
      items.patch(scope, created.item.id, { name: '并发B' } as never, after.item.version, { requestId: 'items-conc-patch-b' }),
    ]);
    expect(patchResults.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(patchResults.filter((result) => result.status === 'rejected')).toHaveLength(1);
  });

  it('历史投影按时间倒序并可 cursor 分页', async () => {
    const created = (await items.create(
      scope,
      { name: '历史分页物', placement: { inbox: true } } as never,
      { requestId: 'items-hist-create' },
    )) as { item: { id: string; version: number } };
    let version = created.item.version;
    for (const status of ['lost', 'donated', 'wishlist'] as const) {
      const patched = (await items.patch(scope, created.item.id, { status } as never, version, {
        requestId: `items-hist-${status}`,
      })) as { item: { version: number } };
      version = patched.item.version;
    }
    const page1 = (await items.history(scope, created.item.id, undefined, 2)) as {
      items: Array<{ id: string; at: string; type: string }>;
      nextCursor: string | null;
      hasMore: boolean;
    };
    expect(page1.items).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).not.toBeNull();
    expect(new Date(page1.items[0]!.at).getTime()).toBeGreaterThanOrEqual(new Date(page1.items[1]!.at).getTime());

    const page2 = (await items.history(scope, created.item.id, page1.nextCursor!, 2)) as {
      items: Array<{ id: string; at: string }>;
      hasMore: boolean;
    };
    const page1Ids = new Set(page1.items.map((entry) => entry.id));
    expect(page2.items.every((entry) => !page1Ids.has(entry.id))).toBe(true);
  });
});

describe('照片 file_refs 与 GC 引用保护（task-55）', () => {
  /** 创建已提交文件行 + 内容寻址对象，返回 fileId 与 storageKey。 */
  async function createCommittedPhotoFile(): Promise<{ fileId: string; storageKey: string }> {
    await media.store.ensureReady();
    const promoted = await media.store.putBuffer(Buffer.from(`photo-${crypto.randomUUID()}`));
    const fileId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, committed_at)
       VALUES ($1,$2,$3,decode($4,'hex'),'image/png',$5,'item_photo','committed',now())`,
      [fileId, scope.familyId, promoted.storageKey, promoted.sha256Hex, promoted.sizeBytes],
    );
    return { fileId, storageKey: promoted.storageKey };
  }

  /** 统计物品引用数。 */
  async function refCount(fileId: string, itemId: string): Promise<number> {
    const result = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM file_refs WHERE file_id = $1 AND owner_type = 'item' AND owner_id = $2`,
      [fileId, itemId],
    );
    return result.rows[0]?.count ?? 0;
  }

  it('创建/删除照片维护 file_refs；GC 对有引用文件不回收，解除后可回收', async () => {
    const file = await createCommittedPhotoFile();
    const created = (await items.create(
      scope,
      { name: '照片物品', photoFileIds: [file.fileId], placement: { inbox: true } } as never,
      { requestId: 'gc-create' },
    )) as { item: { id: string; photos: Array<{ id: string; url: string }> } };
    expect(created.item.photos[0]!.url).toBe(`/api/v1/media/${file.fileId}/content`);
    expect(await refCount(file.fileId, created.item.id)).toBe(1);

    // 软件删除物品不解除引用（可恢复）。
    await items.remove(scope, created.item.id, 1, { requestId: 'gc-soft-delete' });
    expect(await refCount(file.fileId, created.item.id)).toBe(1);

    // 标记文件为已删除且超过宽限期：有引用时 GC 不回收。
    await pool.query(
      `UPDATE files SET state = 'deleted', deleted_at = now() - interval '8 days' WHERE id = $1`,
      [file.fileId],
    );
    const protectedReport = await media.gc.run('items-gc-protected');
    expect(protectedReport.purgedFiles).toBe(0);
    expect(await media.store.statObject(file.storageKey)).not.toBeNull();

    // 删除照片解除引用后，GC 物理回收对象。
    await items.deletePhoto(scope, created.item.id, created.item.photos[0]!.id, {
      requestId: 'gc-delete-photo',
    });
    expect(await refCount(file.fileId, created.item.id)).toBe(0);
    // release 会立即软删 files（内容 404），字节留给 GC；模拟超过 7 天宽限期后再回收。
    await pool.query(
      "UPDATE files SET deleted_at = now() - interval '8 days' WHERE id = $1",
      [file.fileId],
    );
    const releasedReport = await media.gc.run('items-gc-released');
    expect(releasedReport.purgedFiles).toBeGreaterThanOrEqual(1);
    expect(await media.store.statObject(file.storageKey)).toBeNull();
  });

  it('彻底删除物品解除全部照片引用', async () => {
    const file = await createCommittedPhotoFile();
    const created = (await items.create(
      scope,
      { name: '待彻底删除物', photoFileIds: [file.fileId], placement: { inbox: true } } as never,
      { requestId: 'gc-purge-create' },
    )) as { item: { id: string } };
    expect(await refCount(file.fileId, created.item.id)).toBe(1);
    await items.purge(scope, created.item.id, { requestId: 'gc-purge' });
    expect(await refCount(file.fileId, created.item.id)).toBe(0);
    const released = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM files WHERE id = $1',
      [file.fileId],
    );
    expect(released.rows[0]?.deleted_at).not.toBeNull();
    await expect(media.access.openContent(scope as never, file.fileId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('检索投影 API（task-60 / ADR-161 方案 B）', () => {
  it('单条/批量/缺失/跨家庭/软删/位置深链/主图字段', async () => {
    const cellKey = await firstCellKey();
    const cabinet = await pool.query<{ cabinet_id: string; room_id: string; room_name: string; cabinet_name: string }>(
      `SELECT c.id AS cabinet_id, c.room_id, r.name AS room_name, c.name AS cabinet_name
         FROM cabinets c JOIN rooms r ON r.id = c.room_id
        WHERE c.family_id = $1 ORDER BY c.created_at DESC LIMIT 1`,
      [scope.familyId],
    );
    const room = cabinet.rows[0]!;

    const parentCategoryId = crypto.randomUUID();
    const childCategoryId = crypto.randomUUID();
    await pool.query(
      'INSERT INTO categories (id, family_id, name) VALUES ($1,$2,$3)',
      [parentCategoryId, scope.familyId, '家用'],
    );
    await pool.query(
      'INSERT INTO categories (id, family_id, parent_id, name) VALUES ($1,$2,$3,$4)',
      [childCategoryId, scope.familyId, parentCategoryId, '收纳'],
    );
    const tagId = crypto.randomUUID();
    await pool.query('INSERT INTO tags (id, family_id, name) VALUES ($1,$2,$3)', [tagId, scope.familyId, '标签A']);

    const created = (await items.create(
      scope,
      {
        name: '投影物品',
        description: '备注文本',
        categoryId: childCategoryId,
        placement: { cellKey },
        tagIds: [tagId],
      } as never,
      { requestId: 'projection-create' },
    )) as { item: { id: string; version: number } };

    // 主图：已提交文件 + 物品照片（addPhotos 不改 item.version）。
    await media.store.ensureReady();
    const promoted = await media.store.putBuffer(Buffer.from('projection-photo'));
    const fileId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, committed_at)
       VALUES ($1,$2,$3,decode($4,'hex'),'image/png',$5,'item_photo','committed',now())`,
      [fileId, scope.familyId, promoted.storageKey, promoted.sha256Hex, promoted.sizeBytes],
    );
    await items.addPhotos(scope, created.item.id, [fileId], { requestId: 'projection-photo' });

    const projection = await items.getSearchProjection(scope, created.item.id);
    expect(projection).not.toBeNull();
    expect(projection).toMatchObject({
      itemId: created.item.id,
      name: '投影物品',
      status: 'stored',
      categoryPath: '家用 / 收纳',
      category: '家用 / 收纳',
      tags: ['标签A'],
      noteText: '备注文本',
      itemVersion: created.item.version,
      fileId,
      deletedAt: null,
      deepLink: `/cabinets/${room.cabinet_id}?focus=${created.item.id}`,
    });
    expect(projection!.location).toMatchObject({
      roomId: room.room_id,
      roomName: room.room_name,
      cabinetId: room.cabinet_id,
      cabinetName: room.cabinet_name,
      cellKey,
    });
    expect(projection!.location.pathText).toContain(room.room_name);
    expect(projection!.thumbUrl).toContain(`/api/v1/media/${fileId}`);

    // 待归位：位置全空、pathText 待归位、深链回落物品详情。
    const inbox = (await items.create(
      scope,
      { name: '待归位投影', placement: { inbox: true } } as never,
      { requestId: 'projection-inbox' },
    )) as { item: { id: string } };
    const inboxProjection = await items.getSearchProjection(scope, inbox.item.id);
    expect(inboxProjection!.location).toMatchObject({
      roomId: null,
      roomName: null,
      cabinetId: null,
      cabinetName: null,
      cellKey: null,
      containerId: null,
      pathText: '待归位',
    });
    expect(inboxProjection!.deepLink).toBe(`/items/${inbox.item.id}`);

    // 批量：缺失 id / 跨家庭 id 返回 null；单条跨家庭为 null。
    const other = await createFamilyFixture(pool);
    const otherItemId = crypto.randomUUID();
    await pool.query('INSERT INTO items (id, family_id, name) VALUES ($1,$2,$3)', [otherItemId, other.familyId, '他人物品']);
    const batch = await items.getSearchProjections(scope, [created.item.id, crypto.randomUUID(), otherItemId]);
    expect(batch).toHaveLength(3);
    expect(batch[0]?.itemId).toBe(created.item.id);
    expect(batch[1]).toBeNull();
    expect(batch[2]).toBeNull();
    expect(await items.getSearchProjection(scope, otherItemId)).toBeNull();

    // 软删后仍可投影（deletedAt 非空，供索引器移除）；恢复后回到 null。
    await items.remove(scope, created.item.id, created.item.version, { requestId: 'projection-delete' });
    const deletedProjection = await items.getSearchProjection(scope, created.item.id);
    expect(deletedProjection!.deletedAt).not.toBeNull();
    await items.restore(scope, created.item.id, { requestId: 'projection-restore' });

    // favorite：成员级投影口径 + 收藏读取端口（家庭级 reader 为任一成员聚合）。
    expect(batch[0]!.favorite).toBe(false);
    await items.setFavorite(scope, created.item.id, true, { requestId: 'projection-favorite' });
    const favoritedProjection = await items.getSearchProjection(scope, created.item.id);
    expect(favoritedProjection!.favorite).toBe(true);
    const favoriteReader = createFavoriteItemReader({ db: pool });
    const favoritedIds = await favoriteReader.getFavoritedItemIds(scope.familyId, scope.memberId, [
      created.item.id,
      otherItemId,
    ]);
    expect([...favoritedIds]).toEqual([created.item.id]);
    expect(await items.getFavoritedItemIds(scope, [created.item.id, otherItemId])).toEqual(new Set([created.item.id]));

    // Worker 可注入的读取器工厂（不依赖 HTTP）。
    const reader = createItemProjectionReader({ db: pool, location: locationReader });
    expect((await reader.get(scope.familyId, created.item.id))?.name).toBe('投影物品');
    // 未配置 memberId：favorite=家庭内任一成员收藏（索引快照语义）。
    expect((await reader.get(scope.familyId, created.item.id))?.favorite).toBe(true);
    const memberReader = createItemProjectionReader({
      db: pool,
      location: locationReader,
      memberId: scope.memberId,
    });
    expect((await memberReader.get(scope.familyId, created.item.id))?.favorite).toBe(true);
    const readerBatch = await reader.getMany(scope.familyId, [created.item.id, otherItemId]);
    expect(readerBatch.map((item) => item?.itemId ?? null)).toEqual([created.item.id, null]);
  });
});

describe('P3c-FIX：容器位置 P0、位置互斥与 If-Match（task-65）', () => {
  it('容器位置只落 container_id、cellKey 派生；移动进出容器', async () => {
    const cellKey = await firstCellKey();
    const containerResult = (await containers.createInCell(
      spaceScope,
      cellKey,
      { kind: 'box', name: '文件盒A' } as never,
      { requestId: 'p0-container' },
    )) as { container: { id: string; cellKey: string } };
    const containerId = containerResult.container.id;

    const inContainer = (await items.create(
      scope,
      { name: '容器内物品', placement: { containerId } } as never,
      { requestId: 'p0-create-container' },
    )) as { item: { id: string; cellKey: string | null; containerId: string | null; cabinetId: string | null } };
    expect(inContainer.item.containerId).toBe(containerId);
    expect(inContainer.item.cellKey).toBe(cellKey);
    expect(inContainer.item.cabinetId).not.toBeNull();
    const raw = await pool.query<{ cell_id: string | null; container_id: string | null }>(
      'SELECT cell_id, container_id FROM items WHERE id = $1',
      [inContainer.item.id],
    );
    expect(raw.rows[0]).toEqual({ cell_id: null, container_id: containerId });

    // 格位创建 → 移入容器 → 移出到 inbox。
    const placed = (await items.create(
      scope,
      { name: '格位待移入容器', placement: { cellKey } } as never,
      { requestId: 'p0-create-cell' },
    )) as { item: { id: string; version: number } };
    const moved = (await items.move(
      scope,
      placed.item.id,
      { to: { containerId } } as never,
      placed.item.version,
      { requestId: 'p0-move-container' },
    )) as { item: { containerId: string | null; cellKey: string | null }; version: number };
    expect(moved.item.containerId).toBe(containerId);
    expect(moved.item.cellKey).toBe(cellKey);

    const movedOut = (await items.move(
      scope,
      placed.item.id,
      { to: { inbox: true } } as never,
      moved.version,
      { requestId: 'p0-move-inbox' },
    )) as { item: { containerId: string | null; cellKey: string | null } };
    expect(movedOut.item.containerId).toBeNull();
    expect(movedOut.item.cellKey).toBeNull();
  });

  it('位置互斥：cellKey 与 containerId 同时提供 → 422 VALIDATION_FAILED', async () => {
    const cellKey = await firstCellKey();
    const containerResult = (await containers.createInCell(
      spaceScope,
      cellKey,
      { kind: 'basket', name: '篮子A' } as never,
      { requestId: 'p0-mutex-container' },
    )) as { container: { id: string } };
    await expect(
      items.create(
        scope,
        { name: '互斥创建', placement: { cellKey, containerId: containerResult.container.id } } as never,
        { requestId: 'p0-mutex-create' },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', statusCode: 422 });

    const created = (await items.create(
      scope,
      { name: '互斥移动', placement: { inbox: true } } as never,
      { requestId: 'p0-mutex-move-create' },
    )) as { item: { id: string; version: number } };
    await expect(
      items.move(
        scope,
        created.item.id,
        { to: { cellKey, containerId: containerResult.container.id } } as never,
        created.item.version,
        { requestId: 'p0-mutex-move' },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', statusCode: 422 });
  });

  it('If-Match 过期：409 附 current/currentVersion；split 需显式版本', async () => {
    const created = (await items.create(
      scope,
      { name: '版本冲突物品', quantity: 3, unit: '件', placement: { inbox: true } } as never,
      { requestId: 'p0-conflict-create' },
    )) as { item: { id: string; version: number } };

    await expect(
      items.patch(scope, created.item.id, { name: '过期' } as never, created.item.version + 5, {
        requestId: 'p0-conflict-patch',
      }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      statusCode: 409,
      extension: { currentVersion: created.item.version },
    });

    await expect(
      items.split(scope, created.item.id, { splitCount: 1 } as never, created.item.version + 3, {
        requestId: 'p0-conflict-split',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
  });

  it('createItemLocationReader：inbox/格位/容器路径与名称（spaces 端口）', async () => {
    const cellKey = await firstCellKey();
    const cabinet = await pool.query<{ cabinet_id: string; room_name: string; cabinet_name: string }>(
      `SELECT c.id AS cabinet_id, r.name AS room_name, c.name AS cabinet_name
         FROM cabinets c JOIN rooms r ON r.id = c.room_id
        WHERE c.family_id = $1 ORDER BY c.created_at DESC LIMIT 1`,
      [scope.familyId],
    );
    const containerResult = (await containers.createInCell(
      spaceScope,
      cellKey,
      { kind: 'box', name: '文件盒B' } as never,
      { requestId: 'p0-loc-container' },
    )) as { container: { id: string } };

    const reader = createItemLocationReader({ uow });
    const inbox = await reader.describeLocation(scope.familyId, {
      cabinetId: null,
      cellId: null,
      containerId: null,
    });
    expect(inbox.pathText).toBe('待归位');

    const cell = await pool.query<{ id: string }>('SELECT id FROM cells WHERE cell_key = $1', [cellKey]);
    const cellLocation = await reader.describeLocation(scope.familyId, {
      cabinetId: cabinet.rows[0]!.cabinet_id,
      cellId: cell.rows[0]!.id,
      containerId: null,
    });
    expect(cellLocation.roomName).toBe(cabinet.rows[0]!.room_name);
    expect(cellLocation.cabinetName).toBe(cabinet.rows[0]!.cabinet_name);
    expect(cellLocation.cellKey).toBe(cellKey);
    expect(cellLocation.pathText).toContain(cabinet.rows[0]!.room_name);

    const containerLocation = await reader.describeLocation(scope.familyId, {
      cabinetId: null,
      cellId: null,
      containerId: containerResult.container.id,
    });
    expect(containerLocation.containerId).toBe(containerResult.container.id);
    expect(containerLocation.cabinetName).toBe(cabinet.rows[0]!.cabinet_name);
    expect(containerLocation.pathText).toContain('文件盒B');
  });
});

describe('列表 favorite 筛选（P0 修复）', () => {
  it('仅返回当前成员收藏；他人收藏不可见；可与 inbox/分页组合', async () => {
    const favItem = (await items.create(
      scope,
      { name: '我的收藏物', placement: { inbox: true } } as never,
      { requestId: 'fav-filter-create-1' },
    )) as { item: { id: string } };
    const plainItem = (await items.create(
      scope,
      { name: '未收藏物', placement: { inbox: true } } as never,
      { requestId: 'fav-filter-create-2' },
    )) as { item: { id: string } };
    await items.setFavorite(scope, favItem.item.id, true, { requestId: 'fav-filter-set' });

    const list = (await items.list(scope, { favorite: true, sort: 'updatedAt' }, undefined, 50)) as {
      items: Array<{ id: string }>;
    };
    const ids = list.items.map((row) => row.id);
    expect(ids).toContain(favItem.item.id);
    expect(ids).not.toContain(plainItem.item.id);

    // 他人收藏不可见：新建同家庭另一成员并收藏 plainItem。
    const otherUserId = crypto.randomUUID();
    const otherMemberId = crypto.randomUUID();
    await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1,$2,$3)', [
      otherUserId,
      `fav-other-${otherUserId.slice(0, 8)}`,
      '收藏他人',
    ]);
    await pool.query("INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1,$2,$3,'viewer')", [
      otherMemberId,
      scope.familyId,
      otherUserId,
    ]);
    await pool.query('INSERT INTO item_favorites (member_id, item_id) VALUES ($1,$2)', [
      otherMemberId,
      plainItem.item.id,
    ]);
    const afterOther = (await items.list(scope, { favorite: true, sort: 'updatedAt' }, undefined, 50)) as {
      items: Array<{ id: string }>;
    };
    const afterIds = afterOther.items.map((row) => row.id);
    expect(afterIds).toContain(favItem.item.id);
    expect(afterIds).not.toContain(plainItem.item.id);

    // 组合 filter（favorite + inbox）+ 分页 limit=1 / cursor 不报错。
    const firstPage = (await items.list(scope, { favorite: true, inbox: true, sort: 'updatedAt' }, undefined, 1)) as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(firstPage.items).toHaveLength(1);
    if (firstPage.nextCursor !== null) {
      const secondPage = (await items.list(
        scope,
        { favorite: true, inbox: true, sort: 'updatedAt' },
        firstPage.nextCursor,
        1,
      )) as { items: Array<{ id: string }> };
      expect(secondPage.items.every((row) => row.id !== firstPage.items[0]!.id)).toBe(true);
    }
  });
});

describe('回收站 30 天到期与任务化清理（task-107）', () => {
  /** 创建已提交照片文件（files + 内容寻址对象）。 */
  async function createCommittedPhotoFile(): Promise<{ fileId: string }> {
    await media.store.ensureReady();
    const promoted = await media.store.putBuffer(Buffer.from(`trash-photo-${crypto.randomUUID()}`));
    const fileId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, committed_at)
       VALUES ($1,$2,$3,decode($4,'hex'),'image/png',$5,'item_photo','committed',now())`,
      [fileId, scope.familyId, promoted.storageKey, promoted.sha256Hex, promoted.sizeBytes],
    );
    return { fileId };
  }

  /** 创建并软删一个带照片物品，可指定软删时间偏移。 */
  async function createTrashedItem(input: {
    name: string;
    deletedDaysAgo: number;
  }): Promise<{ itemId: string; fileId: string }> {
    const file = await createCommittedPhotoFile();
    const created = (await items.create(
      scope,
      { name: input.name, photoFileIds: [file.fileId], placement: { inbox: true } } as never,
      { requestId: `trash-create-${input.name}` },
    )) as { item: { id: string; version: number } };
    await items.remove(scope, created.item.id, created.item.version, {
      requestId: `trash-remove-${input.name}`,
    });
    await pool.query(`UPDATE items SET deleted_at = now() - ($2 || ' days')::interval WHERE id = $1`, [
      created.item.id,
      String(input.deletedDaysAgo),
    ]);
    return { itemId: created.item.id, fileId: file.fileId };
  }

  /** 生产同款清理器（照片引用经 media release 端口）。 */
  function createCleanup(): ItemTrashCleanup {
    return new ItemTrashCleanup({
      uow,
      photos: {
        release: (tx, fileId, ownerType, ownerId) => media.media.release(tx, fileId, ownerType, ownerId),
      },
    });
  }

  /** 统计文件引用数。 */
  async function refCount(fileId: string, itemId: string): Promise<number> {
    const result = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM file_refs
        WHERE file_id = $1 AND owner_type = 'item' AND owner_id = $2`,
      [fileId, itemId],
    );
    return result.rows[0]?.count ?? 0;
  }

  it('到期项回收站默认不可见/不可恢复；清理释引用、删行、写审计且重复执行幂等', async () => {
    const expired = await createTrashedItem({ name: '已到期物品', deletedDaysAgo: 31 });
    const active = await createTrashedItem({ name: '未到期物品', deletedDaysAgo: 2 });

    const trash = (await items.list(scope, { trash: true, sort: 'updatedAt' }, undefined, 50)) as {
      items: Array<{ id: string }>;
    };
    const trashIds = trash.items.map((row) => row.id);
    expect(trashIds).not.toContain(expired.itemId);
    expect(trashIds).toContain(active.itemId);

    await expect(
      items.restore(scope, expired.itemId, { requestId: 'trash-restore-expired' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const first = await createCleanup().purgeBatch(10);
    expect(first.purged).toBeGreaterThanOrEqual(1);
    const gone = await pool.query('SELECT 1 FROM items WHERE id = $1', [expired.itemId]);
    expect(gone.rowCount).toBe(0);
    expect(await refCount(expired.fileId, expired.itemId)).toBe(0);
    const file = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM files WHERE id = $1',
      [expired.fileId],
    );
    expect(file.rows[0]?.deleted_at).not.toBeNull();
    const audit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'items.trash.purge' AND entity_id = $1`,
      [expired.itemId],
    );
    expect(Number(audit.rows[0]?.count ?? '0')).toBe(1);

    // 幂等：第二次没有可清理项；未到期项仍在回收站且可恢复。
    const second = await createCleanup().purgeBatch(10);
    expect(second.purged).toBe(0);
    const activeRestored = (await items.restore(scope, active.itemId, {
      requestId: 'trash-restore-active',
    })) as { item: { id: string } };
    expect(activeRestored.item.id).toBe(active.itemId);
  });

  it('清理失败整批回滚，记录保留可重试（照片引用解除抛错后重试成功）', async () => {
    const expired = await createTrashedItem({ name: '失败重试物品', deletedDaysAgo: 40 });
    const flaky = new ItemTrashCleanup({
      uow,
      photos: {
        async release() {
          throw new Error('模拟 media 引用解除失败');
        },
      },
    });
    await expect(flaky.purgeBatch(10)).rejects.toThrow('模拟 media 引用解除失败');
    const stillThere = await pool.query('SELECT 1 FROM items WHERE id = $1', [expired.itemId]);
    expect(stillThere.rowCount).toBe(1);
    expect(await refCount(expired.fileId, expired.itemId)).toBe(1);

    const retried = await createCleanup().purgeBatch(10);
    expect(retried.purged).toBeGreaterThanOrEqual(1);
    const gone = await pool.query('SELECT 1 FROM items WHERE id = $1', [expired.itemId]);
    expect(gone.rowCount).toBe(0);
    expect(await refCount(expired.fileId, expired.itemId)).toBe(0);
  });
});
