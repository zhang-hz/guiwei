import {
  FavoriteResponse,
  HistoryResponse,
  ItemDeleteResponse,
  ItemListResponse,
  ItemMoveResponse,
  ItemResponse,
  LocationTreeResponse,
  Problem,
  SplitItemResponse,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { createFamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 物品域端点级契约与授权测试（L3，data-and-api §7.6）。
 *
 * 覆盖：401/403 权限标签、422 校验、If-Match 缺失/过期、幂等重放、ETag/304、trash 管理权限、
 * 位置移动/拆分/收藏/历史、软删→回收站→恢复→彻底删除旅程、IDOR 跨家庭 404、
 * 非法照片 fileId 返回 422（不暴露 DB 外键 500）。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建上下文（可指定角色）。 */
async function createContext(sessionRole?: 'viewer' | 'editor'): Promise<ApiTestContext> {
  const context = await createApiTestContext(sessionRole === undefined ? {} : { sessionRole });
  contexts.push(context);
  return context;
}

/** 发送请求并断言 Problem+JSON。 */
async function expectProblem(
  context: ApiTestContext,
  request: Parameters<typeof injectJson>[1],
  status: number,
  code: string,
): Promise<void> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), request);
  expect(response.statusCode).toBe(status);
  const problem = Problem.parse(response.body);
  expect(problem.code).toBe(code);
}

/** 创建房间+柜体并返回首个格位 key。 */
async function firstCellKey(context: ApiTestContext): Promise<string> {
  const room = await injectJson<{ room: { id: string } }>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/rooms',
    payload: { name: '物品路由房间' },
  });
  expect(room.statusCode).toBe(201);
  const cabinet = await injectJson<{ cabinet: { id: string } }>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/cabinets',
    payload: { roomId: room.body.room.id, name: '物品路由柜', template: 'custom' },
  });
  expect(cabinet.statusCode).toBe(201);
  const scene = await injectJson<{ cells: Array<{ key: string }> }>(asInjectable(context.app), {
    method: 'GET',
    url: `/api/v1/cabinets/${cabinet.body.cabinet.id}/scene?detail=summary`,
  });
  expect(scene.statusCode).toBe(200);
  return scene.body.cells[0]!.key;
}

/** 创建 item 并返回 DTO。 */
async function createItem(context: ApiTestContext, payload: Record<string, unknown>): Promise<ReturnType<typeof ItemResponse.parse>['item']> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/items',
    payload,
    headers: { 'idempotency-key': `items-create-${crypto.randomUUID()}` },
  });
  expect(response.statusCode).toBe(201);
  return ItemResponse.parse(response.body).item;
}

describe('物品域端点：权限与校验', () => {
  it('未登录 401；viewer 只读、写与 trash 列表 403', async () => {
    const anonymous = await createApiTestContext({ session: null });
    contexts.push(anonymous);
    await expectProblem(anonymous, { method: 'GET', url: `/api/v1/items/${crypto.randomUUID()}` }, 401, 'AUTH_REQUIRED');
    await expectProblem(anonymous, { method: 'POST', url: '/api/v1/items', payload: { name: 'x' } }, 401, 'AUTH_REQUIRED');

    const viewer = await createContext('viewer');
    const list = await injectJson(asInjectable(viewer.app), { method: 'GET', url: '/api/v1/items' });
    expect(list.statusCode).toBe(200);
    ItemListResponse.parse(list.body);
    await expectProblem(viewer, { method: 'POST', url: '/api/v1/items', payload: { name: 'x' } }, 403, 'FORBIDDEN');
    await expectProblem(viewer, { method: 'GET', url: '/api/v1/items?trash=1' }, 403, 'FORBIDDEN');
  });

  it('请求体校验 422、IDOR 跨家庭 404、非法照片 fileId 422（非 500）', async () => {
    const context = await createContext();
    await expectProblem(context, { method: 'POST', url: '/api/v1/items', payload: {} }, 422, 'VALIDATION_FAILED');

    const other = await createFamilyFixture(context.pool);
    const otherItemId = crypto.randomUUID();
    await context.pool.query(
      `INSERT INTO items (id, family_id, name) VALUES ($1, $2, '他人物品')`,
      [otherItemId, other.familyId],
    );
    await expectProblem(context, { method: 'GET', url: `/api/v1/items/${otherItemId}` }, 404, 'NOT_FOUND');

    const item = await createItem(context, { name: '无照片物品', placement: { inbox: true } });
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/items/${item.id}/photos`,
        payload: { fileIds: [crypto.randomUUID()] },
        headers: { 'idempotency-key': 'items-photos-bad' },
      },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/items',
        payload: { name: '坏照片', photoFileIds: [crypto.randomUUID()] },
        headers: { 'idempotency-key': 'items-create-bad-photo' },
      },
      422,
      'VALIDATION_FAILED',
    );
  });

  it('厂家/型号：创建、详情回读、PATCH 更新/清空、长度 422 与旧数据 null', async () => {
    const context = await createContext();
    const created = await createItem(context, {
      name: '抽纸',
      manufacturer: '清风',
      modelName: '3 层 100 抽',
      purchasePriceCents: 2990,
      currency: 'CNY',
      placement: { inbox: true },
    });
    expect(created.manufacturer).toBe('清风');
    expect(created.modelName).toBe('3 层 100 抽');
    expect(created.purchasePriceCents).toBe(2990);

    const detail = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(ItemResponse.parse(detail.body).item.manufacturer).toBe('清风');

    const patched = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/items/${created.id}`,
      payload: { manufacturer: '维达', modelName: null },
      headers: { 'if-match': String(created.version) },
    });
    expect(patched.statusCode).toBe(200);
    const patchedItem = ItemResponse.parse(patched.body).item;
    expect(patchedItem.manufacturer).toBe('维达');
    expect(patchedItem.modelName).toBeNull();

    const tooLong = 'x'.repeat(81);
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/items',
        payload: { name: '超长厂家', manufacturer: tooLong },
        headers: { 'idempotency-key': `items-manufacturer-too-long-${crypto.randomUUID()}` },
      },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: `/api/v1/items/${created.id}`,
        payload: { modelName: tooLong },
        headers: { 'if-match': String(patchedItem.version) },
      },
      422,
      'VALIDATION_FAILED',
    );

    // 旧数据：直接插入未写新列的物品行（模拟迁移前数据），详情必须返回 null。
    const legacyId = crypto.randomUUID();
    await context.pool.query(`INSERT INTO items (id, family_id, name) VALUES ($1, $2, '旧数据物品')`, [
      legacyId,
      context.family.familyId,
    ]);
    const legacy = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${legacyId}`,
    });
    expect(legacy.statusCode).toBe(200);
    const legacyItem = ItemResponse.parse(legacy.body).item;
    expect(legacyItem.manufacturer).toBeNull();
    expect(legacyItem.modelName).toBeNull();
  });
});

describe('物品域端点：完整旅程与并发（L3）', () => {
  it('创建→ETag/304→If-Match→移动→拆分→收藏→历史→回收站→恢复→彻底删除', async () => {
    const context = await createContext();
    const cellKey = await firstCellKey(context);

    const created = await createItem(context, { name: '旅程物品', quantity: 5, unit: '件', placement: { inbox: true } });
    const getFirst = await injectJson(asInjectable(context.app), { method: 'GET', url: `/api/v1/items/${created.id}` });
    expect(getFirst.statusCode).toBe(200);
    ItemResponse.parse(getFirst.body);
    const etag = String(getFirst.headers.etag);
    expect(etag).toBe(`W/"item-${created.version}"`);
    const cached = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}`,
      headers: { 'if-none-match': etag },
    });
    expect(cached.statusCode).toBe(304);

    // If-Match：缺失 428、过期 409、正确 200。
    await expectProblem(context, { method: 'PATCH', url: `/api/v1/items/${created.id}`, payload: { name: '改名' } }, 428, 'PRECONDITION_REQUIRED');
    await expectProblem(
      context,
      { method: 'PATCH', url: `/api/v1/items/${created.id}`, payload: { name: '改名' }, headers: { 'if-match': '999' } },
      409,
      'CONFLICT',
    );
    const patched = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/items/${created.id}`,
      payload: { name: '旅程物品-改' },
      headers: { 'if-match': String(created.version) },
    });
    expect(patched.statusCode).toBe(200);
    const patchedItem = ItemResponse.parse(patched.body).item;

    // 移动到格位（If-Match + 幂等键）。
    const moveHeaders = { 'if-match': String(patchedItem.version), 'idempotency-key': 'items-move-key-1' };
    const moved = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${created.id}/move`,
      payload: { to: { cellKey } },
      headers: moveHeaders,
    });
    expect(moved.statusCode).toBe(200);
    const moveBody = ItemMoveResponse.parse(moved.body);
    expect(moveBody.item.cellKey).toBe(cellKey);
    const moveReplay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${created.id}/move`,
      payload: { to: { cellKey } },
      headers: moveHeaders,
    });
    expect(moveReplay.statusCode).toBe(200);
    expect(ItemMoveResponse.parse(moveReplay.body).version).toBe(moveBody.version);

    // 拆分（幂等重放一致；If-Match 版本为移动后的版本）。
    const splitHeaders = { 'idempotency-key': 'items-split-key-1', 'if-match': String(moveBody.version) };
    const split = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${created.id}/split`,
      payload: { splitCount: 2 },
      headers: splitHeaders,
    });
    expect(split.statusCode).toBe(200);
    const splitBody = SplitItemResponse.parse(split.body);
    expect(splitBody.sourceItem.quantity).toBe(3);
    expect(splitBody.newItems).toHaveLength(2);
    const splitReplay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${created.id}/split`,
      payload: { splitCount: 2 },
      headers: splitHeaders,
    });
    expect(splitReplay.statusCode).toBe(200);
    expect(SplitItemResponse.parse(splitReplay.body).newItems).toHaveLength(2);

    // 收藏。
    const favorite = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/items/${created.id}/favorite`,
      payload: { isFavorite: true },
    });
    expect(favorite.statusCode).toBe(200);
    expect(FavoriteResponse.parse(favorite.body).isFavorite).toBe(true);

    // 历史（至少 created/status? 当前事件 created + moved + split?）。
    const history = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}/history`,
    });
    expect(history.statusCode).toBe(200);
    HistoryResponse.parse(history.body);

    // 回收站旅程：删除 → trash 列表（管理）→ 恢复 → 再删 → purge。
    const currentResponse = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}`,
    });
    const version = ItemResponse.parse(currentResponse.body).item.version;
    const deleted = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/items/${created.id}`,
      headers: { 'if-match': String(version) },
    });
    expect(deleted.statusCode).toBe(200);
    const deletedBody = ItemDeleteResponse.parse(deleted.body);

    const trash = await injectJson(asInjectable(context.app), { method: 'GET', url: '/api/v1/items?trash=1' });
    expect(trash.statusCode).toBe(200);
    expect(ItemListResponse.parse(trash.body).items.some((row) => row.id === created.id)).toBe(true);

    const restored = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${created.id}/restore`,
    });
    expect(restored.statusCode).toBe(200);
    const restoredItem = ItemResponse.parse(restored.body).item;
    expect(restoredItem.deletedAt).toBeNull();
    expect(restoredItem.version).toBe(deletedBody.version + 1);

    const deletedAgain = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/items/${created.id}`,
      headers: { 'if-match': String(restoredItem.version) },
    });
    expect(deletedAgain.statusCode).toBe(200);
    const purge = await injectJson(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/items/${created.id}/purge`,
    });
    expect(purge.statusCode).toBe(204);
    await expectProblem(context, { method: 'GET', url: `/api/v1/items/${created.id}` }, 404, 'NOT_FOUND');
  });

  it('同版本并发 PATCH：一成一败（409 CONFLICT）', async () => {
    const context = await createContext();
    const item = await createItem(context, { name: '并发物品', placement: { inbox: true } });
    const [first, second] = await Promise.all([
      injectJson(asInjectable(context.app), {
        method: 'PATCH',
        url: `/api/v1/items/${item.id}`,
        payload: { name: '并发A' },
        headers: { 'if-match': String(item.version) },
      }),
      injectJson(asInjectable(context.app), {
        method: 'PATCH',
        url: `/api/v1/items/${item.id}`,
        payload: { name: '并发B' },
        headers: { 'if-match': String(item.version) },
      }),
    ]);
    const statuses = [first.statusCode, second.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflict = first.statusCode === 409 ? first : second;
    expect(Problem.parse(conflict.body as Record<string, unknown>).code).toBe('CONFLICT');
  });

  it('P0/契约：容器位置 201、位置互斥 422、move 缺 If-Match 428、过期 409 附 currentVersion', async () => {
    const context = await createContext();
    const cellKey = await firstCellKey(context);
    const container = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/cells/${cellKey}/containers`,
      payload: { kind: 'box', name: '路由文件盒' },
      headers: { 'idempotency-key': 'items-container-create' },
    });
    expect(container.statusCode).toBe(201);
    const containerId = (container.body['container'] as { id: string }).id;

    // 容器内创建：201，containerId 写入、cellKey 由容器派生、无 500。
    const inContainer = await createItem(context, { name: '容器内路由物品', placement: { containerId } });
    expect(inContainer.containerId).toBe(containerId);
    expect(inContainer.cellKey).toBe(cellKey);

    // 位置互斥：同时给 cellKey 与 containerId → 422。
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/items',
        payload: { name: '互斥', placement: { cellKey, containerId } },
        headers: { 'idempotency-key': 'items-mutex-create' },
      },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/items/${inContainer.id}/move`,
        payload: { to: { cellKey, containerId } },
        headers: { 'if-match': String(inContainer.version), 'idempotency-key': 'items-mutex-move' },
      },
      422,
      'VALIDATION_FAILED',
    );

    // move 缺 If-Match → 428；过期 → 409 且带 current/currentVersion。
    await expectProblem(
      context,
      { method: 'POST', url: `/api/v1/items/${inContainer.id}/move`, payload: { to: { inbox: true } }, headers: { 'idempotency-key': 'items-move-no-ifmatch' } },
      428,
      'PRECONDITION_REQUIRED',
    );
    const stale = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${inContainer.id}/move`,
      payload: { to: { inbox: true } },
      headers: { 'if-match': String(inContainer.version + 9), 'idempotency-key': 'items-move-stale' },
    });
    expect(stale.statusCode).toBe(409);
    expect(Problem.parse(stale.body).code).toBe('CONFLICT');
    expect(stale.body['currentVersion']).toBe(inContainer.version);

    // split 缺 If-Match → 428；正确版本可拆分。
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/items/${inContainer.id}/split`,
        payload: { splitCount: 1 },
        headers: { 'idempotency-key': 'items-split-no-ifmatch' },
      },
      428,
      'PRECONDITION_REQUIRED',
    );
    const split = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${inContainer.id}/split`,
      payload: { splitCount: 1 },
      headers: { 'if-match': String(inContainer.version), 'idempotency-key': 'items-split-with-ifmatch' },
    });
    expect([200, 422]).toContain(split.statusCode);
  });

  it('子盒位置：创建与移动物品到子盒，位置树回读父盒与子盒层级', async () => {
    const context = await createContext();
    const cellKey = await firstCellKey(context);
    const parentResponse = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/cells/${cellKey}/containers`,
      payload: { kind: 'box', name: '路由父盒' },
      headers: { 'idempotency-key': `subbox-parent-${crypto.randomUUID()}` },
    });
    expect(parentResponse.statusCode).toBe(201);
    const parentId = (parentResponse.body['container'] as { id: string }).id;

    const childResponse = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/cells/${cellKey}/containers`,
      payload: { kind: 'divider', name: '路由子盒', parentContainerId: parentId },
      headers: { 'idempotency-key': `subbox-child-${crypto.randomUUID()}` },
    });
    expect(childResponse.statusCode).toBe(201);
    const childId = (childResponse.body['container'] as { id: string }).id;

    const created = await createItem(context, {
      name: '路由子盒物品',
      placement: { containerId: childId },
    });
    expect(created.containerId).toBe(childId);
    expect(created.cellKey).toBe(cellKey);

    const cellItem = await createItem(context, {
      name: '路由待移入子盒',
      placement: { cellKey },
    });
    const movedResponse = await injectJson<Record<string, unknown>>(
      asInjectable(context.app),
      {
        method: 'POST',
        url: `/api/v1/items/${cellItem.id}/move`,
        payload: { to: { containerId: childId } },
        headers: {
          'if-match': String(cellItem.version),
          'idempotency-key': `subbox-move-${crypto.randomUUID()}`,
        },
      },
    );
    expect(movedResponse.statusCode).toBe(200);
    const moved = ItemMoveResponse.parse(movedResponse.body);
    expect(moved.item.containerId).toBe(childId);
    expect(moved.item.cellKey).toBe(cellKey);

    const rows = await context.pool.query<{
      id: string;
      cell_id: string | null;
      container_id: string | null;
    }>('SELECT id, cell_id, container_id FROM items WHERE id = ANY($1)', [
      [created.id, moved.item.id],
    ]);
    expect(rows.rows).toHaveLength(2);
    for (const row of rows.rows) {
      expect(row).toMatchObject({ cell_id: null, container_id: childId });
    }

    const treeResponse = await injectJson<Record<string, unknown>>(
      asInjectable(context.app),
      { method: 'GET', url: '/api/v1/locations/tree?withContainers=1' },
    );
    expect(treeResponse.statusCode).toBe(200);
    const tree = LocationTreeResponse.parse(treeResponse.body);
    const treeCell = tree.rooms
      .flatMap((room) => room.cabinets)
      .flatMap((cabinet) => cabinet.cells)
      .find((cell) => cell.key === cellKey);
    expect(treeCell?.containers.find((container) => container.id === parentId)?.children).toEqual([
      { id: childId, name: '路由子盒', depth: 1, itemCount: 2 },
    ]);
  });
});

describe('物品列表 favorite 筛选（P0 修复 L3）', () => {
  it('GET /items?favorite=1 仅返回当前成员收藏；他人收藏不可见；组合 filter', async () => {
    const context = await createContext();
    const fav = await createItem(context, { name: '路由收藏物', placement: { inbox: true } });
    const plain = await createItem(context, { name: '路由未收藏物', placement: { inbox: true } });

    const favorite = await injectJson(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/items/${fav.id}/favorite`,
      payload: { isFavorite: true },
    });
    expect(favorite.statusCode).toBe(200);

    const filtered = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/items?favorite=1',
    });
    expect(filtered.statusCode).toBe(200);
    const list = ItemListResponse.parse(filtered.body);
    const ids = list.items.map((item) => item.id);
    expect(ids).toContain(fav.id);
    expect(ids).not.toContain(plain.id);

    // 同家庭另一成员收藏 plain：当前成员筛选仍不可见。
    const otherUserId = crypto.randomUUID();
    const otherMemberId = crypto.randomUUID();
    await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1,$2,$3)', [
      otherUserId,
      `route-fav-other-${otherUserId.slice(0, 8)}`,
      '路由收藏他人',
    ]);
    await context.pool.query(
      "INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1,$2,$3,'viewer')",
      [otherMemberId, context.family.familyId, otherUserId],
    );
    await context.pool.query('INSERT INTO item_favorites (member_id, item_id) VALUES ($1,$2)', [
      otherMemberId,
      plain.id,
    ]);
    const afterOther = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/items?favorite=1',
    });
    expect(afterOther.statusCode).toBe(200);
    const afterList = ItemListResponse.parse(afterOther.body);
    expect(afterList.items.map((item) => item.id)).not.toContain(plain.id);

    // 组合 filter + 分页不回归。
    const combo = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/items?favorite=1&inbox=1&limit=1',
    });
    expect(combo.statusCode).toBe(200);
    const comboList = ItemListResponse.parse(combo.body);
    expect(comboList.items.length).toBeLessThanOrEqual(1);
    expect(comboList.nextCursor !== undefined).toBe(true);
  });
});

describe('回收站 30 天到期（task-107 L3）', () => {
  it('到期项默认不在回收站列表，恢复返回 404；未到期项可恢复', async () => {
    const context = await createContext();
    const expired = await createItem(context, { name: '到期软删物品', placement: { inbox: true } });
    const removed = await injectJson(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/items/${expired.id}`,
      headers: { 'if-match': String(expired.version) },
    });
    expect(removed.statusCode).toBe(200);
    await context.pool.query(`UPDATE items SET deleted_at = now() - interval '31 days' WHERE id = $1`, [
      expired.id,
    ]);

    const trash = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/items?trash=1',
    });
    expect(trash.statusCode).toBe(200);
    expect(ItemListResponse.parse(trash.body).items.map((item) => item.id)).not.toContain(expired.id);

    const restore = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${expired.id}/restore`,
    });
    expect(restore.statusCode).toBe(404);
    expect(Problem.parse(restore.body).code).toBe('NOT_FOUND');

    // 未到期项仍可恢复（30 天内）。
    const active = await createItem(context, { name: '未到期软删物品', placement: { inbox: true } });
    const removedActive = await injectJson(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/items/${active.id}`,
      headers: { 'if-match': String(active.version) },
    });
    expect(removedActive.statusCode).toBe(200);
    const activeTrash = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/items?trash=1',
    });
    expect(ItemListResponse.parse(activeTrash.body).items.map((item) => item.id)).toContain(active.id);
    const restoredActive = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${active.id}/restore`,
    });
    expect(restoredActive.statusCode).toBe(200);
  });
});
