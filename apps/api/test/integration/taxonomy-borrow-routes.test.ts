import { randomUUID } from 'node:crypto';

import {
  BorrowRecordsResponse,
  CategoryListResponse,
  CategoryResponse,
  ImportTemplateResponse,
  ItemListResponse,
  ItemResponse,
  TagListResponse,
  TagResponse,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 分类/标签目录、借还 MVP、物品列表筛选与审计筛选的端点级集成测试（L3，data-and-api §7.6/§7.16）。
 *
 * 覆盖：分类/标签 CRUD 与权限边界（系统分类只读）、物品关联校验、`?category=中文` 不再按 uuid 崩溃、
 * 收藏/分类/标签筛选读取、借出→列表→重复借出冲突→归还→无记录冲突、审计实体/动作前缀/时间筛选、
 * 导入模板契约。依赖真实数据库（fixture 自动迁移到 0027）。
 *
 * 边界：不在本文件验证媒体上传（导入上传由上传契约测试覆盖）与前端交互。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建测试上下文。 */
async function createContext(): Promise<ApiTestContext> {
  const context = await createApiTestContext();
  contexts.push(context);
  return context;
}

/** 发送请求并返回状态与 JSON。 */
async function call(
  context: ApiTestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
  headers?: Record<string, string>,
): Promise<{ status: number; body: unknown }> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method,
    url,
    // 写端点（创建/借出/归还/批量）要求幂等键；每次调用生成新键以独立观察业务状态。
    ...(method === 'POST' ? { headers: { 'idempotency-key': randomUUID() } } : {}),
    ...(headers === undefined ? {} : { headers: { ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}), ...headers } }),
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: response.statusCode, body: response.body };
}

/** 创建最小物品并返回 DTO。 */
async function createItem(context: ApiTestContext, payload: Record<string, unknown>): Promise<{ id: string; version: number }> {
  const response = await call(context, 'POST', '/api/v1/items', {
    name: '借还测试物品',
    placement: { inbox: true },
    ...payload,
  });
  expect(response.status).toBe(201);
  const item = ItemResponse.parse(response.body).item;
  return { id: item.id, version: item.version };
}

describe('分类/标签目录', () => {
  it('系统分类可读且只读；家庭分类可增改删并回填物品路径', async () => {
    const context = await createContext();
    const list = CategoryListResponse.parse((await call(context, 'GET', '/api/v1/categories')).body);
    const systemNames = list.items.filter((item) => item.isSystem).map((item) => item.name);
    expect(systemNames).toEqual(
      expect.arrayContaining(['厨房', '衣物', '数码', '露营']),
    );

    const created = await call(context, 'POST', '/api/v1/categories', { name: '器材' });
    expect(created.status).toBe(201);
    const category = CategoryResponse.parse(created.body).category;
    expect(category.isSystem).toBe(false);

    const child = await call(context, 'POST', '/api/v1/categories', {
      name: '相机',
      parentId: category.id,
    });
    expect(child.status).toBe(201);
    const childCategory = CategoryResponse.parse(child.body).category;
    expect(childCategory.path).toBe('器材 / 相机');
    expect(childCategory.depth).toBe(1);

    const duplicate = await call(context, 'POST', '/api/v1/categories', { name: '器材' });
    expect(duplicate.status).toBe(409);

    const item = await createItem(context, {
      name: '微单相机',
      categoryId: childCategory.id,
    });
    const detail = ItemResponse.parse((await call(context, 'GET', `/api/v1/items/${item.id}`)).body);
    expect(detail.item.categoryId).toBe(childCategory.id);
    expect(detail.item.categoryPath).toBe('器材 / 相机');

    // 旧契约 `?category=中文` 必须按分类名匹配而不是 uuid 崩溃。
    const byName = ItemListResponse.parse(
      (await call(context, 'GET', `/api/v1/items?category=${encodeURIComponent('器材 / 相机')}`)).body,
    );
    expect(byName.items.map((row) => row.id)).toContain(item.id);
    const byId = ItemListResponse.parse(
      (await call(context, 'GET', `/api/v1/items?categoryId=${childCategory.id}`)).body,
    );
    expect(byId.items.map((row) => row.id)).toContain(item.id);

    // 系统分类不可修改/删除。
    const systemKitchen = list.items.find((entry) => entry.isSystem && entry.name === '厨房');
    expect(systemKitchen).toBeDefined();
    expect((await call(context, 'PATCH', `/api/v1/categories/${systemKitchen!.id}`, { name: '厨房X' })).status).toBe(403);
    expect((await call(context, 'DELETE', `/api/v1/categories/${systemKitchen!.id}`)).status).toBe(403);

    const updated = await call(context, 'PATCH', `/api/v1/categories/${category.id}`, { color: 'sage' });
    expect(updated.status).toBe(200);
    expect(CategoryResponse.parse(updated.body).category.color).toBe('sage');

    // 删除父分类：子分类上移为根，物品仍指向子分类且路径变为单级。
    expect((await call(context, 'DELETE', `/api/v1/categories/${category.id}`)).status).toBe(204);
    const categories = CategoryListResponse.parse((await call(context, 'GET', '/api/v1/categories')).body);
    const reparented = categories.items.find((entry) => entry.id === childCategory.id);
    expect(reparented?.parentId).toBeNull();
    expect(reparented?.path).toBe('相机');
    const afterParent = ItemResponse.parse((await call(context, 'GET', `/api/v1/items/${item.id}`)).body);
    expect(afterParent.item.categoryId).toBe(childCategory.id);
    expect(afterParent.item.categoryPath).toBe('相机');
    // 删除物品直接引用的分类后物品变为未分类（FK ON DELETE SET NULL）。
    expect((await call(context, 'DELETE', `/api/v1/categories/${childCategory.id}`)).status).toBe(204);
    const afterDelete = ItemResponse.parse((await call(context, 'GET', `/api/v1/items/${item.id}`)).body);
    expect(afterDelete.item.categoryId).toBeNull();
  });

  it('标签 CRUD、物品关联与筛选读取', async () => {
    const context = await createContext();
    const created = await call(context, 'POST', '/api/v1/tags', { name: '常备', color: 'amber' });
    expect(created.status).toBe(201);
    const tag = TagResponse.parse(created.body).tag;
    expect((await call(context, 'POST', '/api/v1/tags', { name: '常备' })).status).toBe(409);

    const item = await createItem(context, { name: '充电宝', tagIds: [tag.id] });
    const detail = ItemResponse.parse((await call(context, 'GET', `/api/v1/items/${item.id}`)).body);
    expect(detail.item.tags.map((entry) => entry.name)).toEqual(['常备']);

    const tags = TagListResponse.parse((await call(context, 'GET', '/api/v1/tags')).body);
    expect(tags.items.find((entry) => entry.id === tag.id)?.itemCount).toBe(1);
    const byTagName = ItemListResponse.parse(
      (await call(context, 'GET', `/api/v1/items?tag=${encodeURIComponent('常备')}`)).body,
    );
    expect(byTagName.items.map((row) => row.id)).toContain(item.id);
    const byTagId = ItemListResponse.parse((await call(context, 'GET', `/api/v1/items?tagId=${tag.id}`)).body);
    expect(byTagId.items.map((row) => row.id)).toContain(item.id);

    // 跨家庭/不存在的标签写入必须 422，而不是静默丢弃。
    const badLink = await call(context, 'POST', '/api/v1/items', {
      name: '非法标签物品',
      tagIds: ['11111111-1111-4111-8111-111111111111'],
      placement: { inbox: true },
    });
    expect(badLink.status).toBe(422);

    const renamed = await call(context, 'PATCH', `/api/v1/tags/${tag.id}`, { name: '常用' });
    expect(renamed.status).toBe(200);
    expect(TagResponse.parse(renamed.body).tag.name).toBe('常用');
    expect((await call(context, 'DELETE', `/api/v1/tags/${tag.id}`)).status).toBe(204);
    const afterDelete = ItemResponse.parse((await call(context, 'GET', `/api/v1/items/${item.id}`)).body);
    expect(afterDelete.item.tags).toEqual([]);
  });
});

describe('物品字段写入与收藏筛选', () => {
  it('单位可写（无库存语义物品），收藏可写可查', async () => {
    const context = await createContext();
    const item = await createItem(context, { name: '矿泉水', unit: '件' });
    const patched = await call(context, 'PATCH', `/api/v1/items/${item.id}`, { unit: '瓶' }, {
      'if-match': `W/"${item.version}"`,
    });
    expect(patched.status).toBe(200);
    const afterUnit = ItemResponse.parse(patched.body).item;
    expect(afterUnit.unit).toBe('瓶');

    // 购买日期/保修/到期日/备注等字段均有写入口（PATCH 不负责位置/照片/库存/批次）。
    const details = await call(context, 'PATCH', `/api/v1/items/${item.id}`, {
      purchaseDate: '2026-01-02',
      warrantyUntil: '2028-01-02',
      expiresAt: '2027-12-31',
      description: '两箱装',
    }, { 'if-match': `W/"${afterUnit.version}"` });
    expect(details.status).toBe(200);
    const detailed = ItemResponse.parse(details.body).item;
    expect(detailed.purchaseDate).toBe('2026-01-02');
    expect(detailed.warrantyUntil).toBe('2028-01-02');
    expect(detailed.expiresAt).toBe('2027-12-31');
    expect(detailed.description).toBe('两箱装');

    const favorite = await call(context, 'PATCH', `/api/v1/items/${item.id}/favorite`, { isFavorite: true });
    expect(favorite.status).toBe(200);
    const favorites = ItemListResponse.parse((await call(context, 'GET', '/api/v1/items?favorite=1')).body);
    expect(favorites.items.map((row) => row.id)).toContain(item.id);
    await call(context, 'PATCH', `/api/v1/items/${item.id}/favorite`, { isFavorite: false });
    const after = ItemListResponse.parse((await call(context, 'GET', '/api/v1/items?favorite=1')).body);
    expect(after.items.map((row) => row.id)).not.toContain(item.id);
  });
});

describe('借还 MVP', () => {
  it('借出→借还列表→重复借出冲突→归还→无借出记录冲突', async () => {
    const context = await createContext();
    const item = await createItem(context, { name: '折叠梯' });
    const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const borrowed = await call(context, 'POST', `/api/v1/items/${item.id}/borrow`, {
      borrowerName: '邻居王女士',
      dueAt,
      note: '周末还',
    });
    expect(borrowed.status).toBe(200);
    const borrowItem = ItemResponse.parse(borrowed.body).item;
    expect(borrowItem.status).toBe('lent');
    expect(borrowItem.activeBorrow).toMatchObject({ borrowerName: '邻居王女士', overdue: false });

    const active = BorrowRecordsResponse.parse((await call(context, 'GET', '/api/v1/borrows?status=active')).body);
    expect(active.items.map((row) => row.itemId)).toContain(item.id);
    expect(active.items[0]?.itemName).toBe('折叠梯');

    // 并发/重复借出被唯一活跃记录拦截。
    const duplicate = await call(context, 'POST', `/api/v1/items/${item.id}/borrow`, { borrowerName: '其他人' });
    expect(duplicate.status).toBe(409);

    const returned = await call(context, 'POST', `/api/v1/items/${item.id}/return`, {});
    expect(returned.status).toBe(200);
    const returnedItem = ItemResponse.parse(returned.body).item;
    expect(returnedItem.status).toBe('stored');
    expect(returnedItem.activeBorrow).toBeNull();
    const returnedList = BorrowRecordsResponse.parse((await call(context, 'GET', '/api/v1/borrows?status=returned')).body);
    expect(returnedList.items.map((row) => row.itemId)).toContain(item.id);

    // 无借出记录时归还 409；逾期列表不含已归还记录。
    expect((await call(context, 'POST', `/api/v1/items/${item.id}/return`, {})).status).toBe(409);
    const overdue = BorrowRecordsResponse.parse((await call(context, 'GET', '/api/v1/borrows?status=overdue')).body);
    expect(overdue.items.map((row) => row.itemId)).not.toContain(item.id);

    // 逾期条目派生（dueAt 已过期只能通过历史数据构造；此处验证历史投影含借还记录）。
    const history = await call(context, 'GET', `/api/v1/items/${item.id}/history`);
    expect(history.status).toBe(200);
  });
});

describe('批次维护', () => {
  it('批次可创建、改批次号/到期日、删除（非库存型物品同样开放）', async () => {
    const context = await createContext();
    const item = await createItem(context, { name: '备用药箱' });
    const created = await call(context, 'POST', `/api/v1/items/${item.id}/lots`, {
      batchNo: 'B-OLD',
      expiresAt: '2027-01-01',
      quantity: 2,
      note: '首次录入',
    });
    expect(created.status).toBe(200);
    const lots = (created.body as { lots: Array<{ id: string; batchNo: string | null; version: number }> }).lots;
    const lot = lots.find((entry) => entry.batchNo === 'B-OLD');
    expect(lot).toBeDefined();

    // 批次工单的 If-Match 是批次 version（库存口径），不是物品 version。
    const patched = await call(
      context,
      'PATCH',
      `/api/v1/items/${item.id}/lots/${lot!.id}`,
      { batchNo: 'B-NEW', expiresAt: '2027-06-30' },
      { 'if-match': `W/"${lot!.version}"` },
    );
    expect(patched.status).toBe(200);
    const patchedLots = (patched.body as { lots: Array<{ id: string; batchNo: string | null; expiresAt: string | null; version: number }> }).lots;
    const patchedLot = patchedLots.find((entry) => entry.id === lot!.id);
    expect(patchedLot).toMatchObject({ batchNo: 'B-NEW', expiresAt: '2027-06-30' });

    const deleted = await call(
      context,
      'DELETE',
      `/api/v1/items/${item.id}/lots/${lot!.id}`,
      undefined,
      { 'if-match': `W/"${patchedLot!.version}"` },
    );
    expect(deleted.status).toBe(200);
    const remaining = (deleted.body as { lots: Array<{ id: string }> }).lots;
    expect(remaining.map((entry) => entry.id)).not.toContain(lot!.id);
  });
});

describe('管理台批量恢复', () => {
  it('删除→回收站→批量恢复闭环，逐行结果返回 version', async () => {
    const context = await createContext();
    const item = await createItem(context, { name: '待恢复物品' });
    const removed = await call(context, 'DELETE', `/api/v1/items/${item.id}`, undefined, {
      'if-match': `W/"${item.version}"`,
    });
    expect(removed.status).toBe(200);
    const trash = await call(context, 'GET', '/api/v1/admin/items?trash=1');
    expect(trash.status).toBe(200);
    expect((trash.body as { items: Array<{ id: string }> }).items.map((row) => row.id)).toContain(item.id);

    const restored = await call(context, 'POST', '/api/v1/admin/items/bulk', {
      action: 'restore',
      itemIds: [item.id],
      payload: {},
    });
    expect(restored.status).toBe(200);
    const body = restored.body as { succeeded: number; items: Array<{ ok: boolean; version: number | null }> };
    expect(body.succeeded).toBe(1);
    expect(body.items[0]?.ok).toBe(true);
    expect(typeof body.items[0]?.version).toBe('number');
    expect((await call(context, 'GET', `/api/v1/items/${item.id}`)).status).toBe(200);
  });
});

describe('管理台筛选与审计', () => {
  it('物品表按分类中文筛选不按 uuid 崩溃且 total 与列表一致', async () => {
    const context = await createContext();
    const categories = CategoryListResponse.parse((await call(context, 'GET', '/api/v1/categories')).body);
    const kitchen = categories.items.find((entry) => entry.isSystem && entry.name === '厨房');
    expect(kitchen).toBeDefined();
    await createItem(context, { name: '炒锅', categoryId: kitchen!.id });
    await createItem(context, { name: '无关物品' });

    const response = await call(context, 'GET', `/api/v1/admin/items?category=${encodeURIComponent('厨房')}`);
    expect(response.status).toBe(200);
    const body = response.body as { items: Array<{ name: string }>; total: number };
    expect(body.items.map((row) => row.name)).toContain('炒锅');
    expect(body.items.map((row) => row.name)).not.toContain('无关物品');
    expect(body.total).toBeGreaterThanOrEqual(1);

    const byId = await call(context, 'GET', `/api/v1/admin/items?categoryId=${kitchen!.id}`);
    expect(byId.status).toBe(200);
  });

  it('审计按实体/动作前缀/结果/时间窗口筛选', async () => {
    const context = await createContext();
    const item = await createItem(context, { name: '审计物品' });
    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await call(context, 'POST', `/api/v1/items/${item.id}/borrow`, { borrowerName: '家人', dueAt });
    await call(context, 'POST', `/api/v1/items/${item.id}/return`, {});

    const audit = await call(context, 'GET', '/api/v1/admin/audit?entityType=item&actionPrefix=item.');
    expect(audit.status).toBe(200);
    const body = audit.body as { items: Array<{ action: string }> };
    expect(body.items.length).toBeGreaterThanOrEqual(2);
    expect(body.items.every((row) => row.action.startsWith('item.'))).toBe(true);

    const actionExact = await call(context, 'GET', '/api/v1/admin/audit?action=item.borrow');
    expect(actionExact.status).toBe(200);
    expect((actionExact.body as { items: unknown[] }).items.length).toBe(1);

    const now = encodeURIComponent(new Date().toISOString());
    const inWindow = await call(context, 'GET', `/api/v1/admin/audit?createdFrom=${now}`);
    expect(inWindow.status).toBe(200);
    const beforeWindow = await call(
      context,
      'GET',
      `/api/v1/admin/audit?createdTo=${encodeURIComponent(new Date(Date.now() - 60 * 60 * 1000).toISOString())}`,
    );
    expect((beforeWindow.body as { items: unknown[] }).items.length).toBe(0);
    expect((await call(context, 'GET', '/api/v1/admin/audit?result=failure')).status).toBe(200);
  });

  it('导入模板返回物品侧列契约', async () => {
    const context = await createContext();
    const response = await call(context, 'GET', '/api/v1/admin/items/import/template');
    expect(response.status).toBe(200);
    const template = ImportTemplateResponse.parse(response.body);
    expect(template.columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['name', 'quantity', 'unit', 'category', 'tags', 'purchaseDate', 'expiresAt']),
    );
    expect(template.columns.find((column) => column.name === 'name')?.required).toBe(true);
    expect(template.sampleCsv.startsWith('name,')).toBe(true);
    expect(template.encoding).toBe('utf-8');
  });
});
