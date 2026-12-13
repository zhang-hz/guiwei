/**
 * PR1-03 物品/库存数据不变量真实链路证据（task-121）。
 *
 * 覆盖 fix-plan §2.3 PR1-03 的 13 个 rowId 中可经真实 HTTP 验证的部分：
 * REQ-0137/0171 模型绑定与回退、REQ-0140 借还审计、REQ-1303/1310/1312/1318/1483 软删恢复与位置丢失回待归位、
 * REQ-1376/1385/1386/1389 照片上限/主图顺延/软删保留、库存版本/幂等（PR1-03 验收口径）。
 *
 * 实现缺口用 `it.fails` 明确记录；每行的映射与缺口 file:line 见 `docs/progress/pr1-03-evidence.md`。
 */

import { createHash } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createClientForToken,
  createRealApiContext,
  createSession,
  type RealApiContext,
} from '../../../apps/api/test/support/real-link-api-context.ts';
import type { ApiClient } from '../../helpers/api-client.ts';

let context: RealApiContext;
let client: ApiClient;
let token: string;

const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
);

function sha(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 读取 Problem code（无 Problem 时为 undefined）。 */
function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

/** 唯一 PNG 字节（避免同家庭秒传去重）。 */
function uniquePng(index: number): Uint8Array {
  return new Uint8Array([...PNG, index & 0xff]);
}

async function raw(method: string, path: string, body?: Uint8Array): Promise<Response> {
  const origin = context.apiBaseUrl.replace(/\/api\/v1$/u, '');
  return fetch(`${origin}${path}`, {
    method,
    headers: { cookie: `__Host-guiwei_sid=${token}`, 'content-type': 'application/octet-stream' },
    ...(body === undefined ? {} : { body }),
  });
}

/** 上传一张唯一照片并返回 fileId。 */
async function upload(index: number): Promise<string> {
  const bytes = uniquePng(index);
  const begin = await client.post<Record<string, unknown>>('/media/uploads', {
    body: { fileName: `pr1-03-${index}.png`, mime: 'image/png', sizeBytes: bytes.length, sha256: sha(bytes), kind: 'item_photo' },
    idempotencyKey: `pr1-03-begin-${index}-${Date.now()}`,
  });
  expect(begin.status).toBe(201);
  expect((await raw('PUT', String(begin.body.contentUrl), bytes)).status).toBe(200);
  const complete = await client.post<Record<string, unknown>>(`/media/uploads/${String(begin.body.uploadId)}/complete`, {
    body: { sha256: sha(bytes) },
    idempotencyKey: `pr1-03-complete-${String(begin.body.uploadId)}`,
  });
  expect(complete.status).toBe(201);
  return String(complete.body.fileId);
}

async function createItem(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await client.post<{ item: Record<string, unknown> }>('/items', {
    body,
    idempotencyKey: `pr1-03-item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  expect(response.status).toBe(201);
  return response.body.item;
}

async function cabinetWithCell(): Promise<{ cabinetId: string; cellKey: string }> {
  const room = await client.post<{ room: { id: string } }>('/rooms', { body: { name: `PR103房-${Date.now()}` } });
  expect(room.status).toBe(201);
  const cabinet = await client.post<{ cabinet: { id: string } }>('/cabinets', {
    body: { roomId: room.body.room.id, name: `PR103柜-${Date.now()}`, template: 'bookshelf' },
  });
  expect(cabinet.status).toBe(201);
  const scene = await client.get<{ cells: Array<{ key: string }> }>(
    `/cabinets/${cabinet.body.cabinet.id}/scene?detail=summary`,
  );
  expect(scene.status).toBe(200);
  return { cabinetId: cabinet.body.cabinet.id, cellKey: scene.body.cells[0]!.key };
}

async function currentItem(itemId: string): Promise<Record<string, unknown>> {
  const response = await client.get<{ item: Record<string, unknown> }>(`/items/${itemId}`);
  expect(response.status).toBe(200);
  return response.body.item;
}

/** 播种一个家庭可见、revision=1 available 的模型文档（真实 FK 目标）。 */
async function seedModel(): Promise<string> {
  const modelId = crypto.randomUUID();
  const contentHash = createHash('sha256').update(modelId).digest();
  await context.pool.query(
    `INSERT INTO model_documents (id, revision, family_id, doc, content_hash, format_version, compiler_version, source, status, generator)
     VALUES ($1, 1, $2, '{}'::jsonb, $3, 1, 'qa', 'qa', 'available', 'qa')`,
    [modelId, context.family.familyId, contentHash],
  );
  return modelId;
}

beforeAll(async () => {
  context = await createRealApiContext();
  const session = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  token = session.token;
  client = createClientForToken(context, session.token);
}, 180_000);

afterAll(async () => {
  await context?.close();
});

describe('PR1-03：模型绑定与回退链（REQ-0137/REQ-0171）', () => {
  it('PATCH /items/:id/model 绑定模型/覆盖并写 history；DTO 返回 model 字段', async () => {
    const item = await createItem({ name: '模型绑定物品' });
    const modelId = crypto.randomUUID();
    const contentHash = createHash('sha256').update(modelId).digest();
    await context.pool.query(
      `INSERT INTO model_documents (id, revision, family_id, doc, content_hash, format_version, compiler_version, source, status, generator)
       VALUES ($1, 1, $2, '{}'::jsonb, $3, 1, 'qa', 'qa', 'available', 'qa')`,
      [modelId, context.family.familyId, contentHash],
    );
    const response = await client.patch<{ item: { version: number; model: Record<string, unknown> } }>(
      `/items/${String(item.id)}/model`,
      {
        body: { modelId, revision: 1, overrides: { scale: 1.2, primaryColor: '#AABBCC' } },
        ifMatch: String(item.version),
        idempotencyKey: `pr1-03-model-${String(item.id)}`,
      },
    );
    expect(response.status).toBe(200);
    expect(response.body.item.model.modelId).toBe(modelId);
    expect(response.body.item.model.revision).toBe(1);
    expect(response.body.item.model.overrides).toEqual({ scale: 1.2, primaryColor: '#AABBCC' });
    expect(response.body.item.model.resolvedStatus).toBe('exact');

    const history = await client.get<{ items: Array<{ type: string }> }>(`/items/${String(item.id)}/history?limit=50`);
    expect(history.body.items.some((event) => event.type === 'model_changed')).toBe(true);
  });

  it('未知/跨家庭 modelId 绑定 → 404 NOT_FOUND（原 FK 23503→500 回归）', async () => {
    const item = await createItem({ name: '模型校验物品' });
    const response = await client.patch(`/items/${String(item.id)}/model`, {
      body: { modelId: crypto.randomUUID(), revision: 1 },
      ifMatch: String(item.version),
      idempotencyKey: `pr1-03-model-invalid-${String(item.id)}`,
    });
    expect(response.status).toBe(404);
    expect(codeOf(response)).toBe('NOT_FOUND');
  });

  it('rev2 archived + rev1 available → resolvedStatus=fallback_previous 且 modelFallback 可切回', async () => {
    const item = await createItem({ name: '模型回退物品' });
    const modelId = crypto.randomUUID();
    const hash = (revision: number): Buffer => createHash('sha256').update(`${modelId}:${revision}`).digest();
    await context.pool.query(
      `INSERT INTO model_documents
         (id, revision, family_id, doc, content_hash, format_version, compiler_version, source, status, generator)
       VALUES
         ($1, 1, $2, '{}'::jsonb, $3, 1, 'qa', 'qa', 'available', 'qa'),
         ($1, 2, $2, '{}'::jsonb, $4, 1, 'qa', 'qa', 'archived', 'qa')`,
      [modelId, context.family.familyId, hash(1), hash(2)],
    );
    const patched = await client.patch<{ item: { version: number } }>(`/items/${String(item.id)}/model`, {
      body: { modelId, revision: 2 },
      ifMatch: String(item.version),
      idempotencyKey: `pr1-03-model-fallback-${String(item.id)}`,
    });
    expect(patched.status).toBe(200);
    const detail = await client.get<{
      item: {
        model: { resolvedStatus: string; fallbackFromRevision: number | null };
        modelFallback: { modelId: string; revision: number; source: string; reason?: string } | null;
      };
    }>(`/items/${String(item.id)}`);
    expect(detail.status).toBe(200);
    expect(detail.body.item.model.resolvedStatus).toBe('fallback_previous');
    expect(detail.body.item.model.fallbackFromRevision).toBe(1);
    expect(detail.body.item.modelFallback).toMatchObject({ modelId, revision: 1, source: 'previous_revision' });
  });
});

describe('PR1-03：借还状态与审计（REQ-0140）', () => {
  it('借出→lent+borrowRecord+history(lent)，归还→stored+history(returned)', async () => {
    const item = await createItem({ name: '借还物品' });
    const borrowed = await client.post<{ item: { status: string }; borrowRecord: { id: string; outAt: string } }>(
      `/items/${String(item.id)}/borrow`,
      {
        body: { borrowerName: '外部朋友', dueAt: new Date(Date.now() + 86_400_000).toISOString(), note: 'PR1-03' },
        idempotencyKey: `pr1-03-borrow-${String(item.id)}`,
      },
    );
    expect(borrowed.status).toBe(200);
    expect(borrowed.body.item.status).toBe('lent');
    expect(borrowed.body.borrowRecord.id.length).toBeGreaterThan(0);
    const lentHistory = await client.get<{ items: Array<{ type: string }> }>(`/items/${String(item.id)}/history?limit=50`);
    expect(lentHistory.body.items.some((event) => event.type === 'lent')).toBe(true);

    const returned = await client.post<{ item: { status: string } }>(`/items/${String(item.id)}/return`, {
      body: { note: '已归还' },
      idempotencyKey: `pr1-03-return-${String(item.id)}`,
    });
    expect(returned.status).toBe(200);
    expect(returned.body.item.status).toBe('stored');
    const returnedHistory = await client.get<{ items: Array<{ type: string }> }>(`/items/${String(item.id)}/history?limit=50`);
    expect(returnedHistory.body.items.some((event) => event.type === 'returned')).toBe(true);
  });
});

describe('PR1-03：软删恢复/位置丢失/同位置同名（REQ-1303/1310/1312/1318/1483）', () => {
  it('原位置（柜体）删除后恢复→待归位，照片等原数据保留；同名同位置可并存', async () => {
    const { cabinetId, cellKey } = await cabinetWithCell();
    const item = await createItem({ name: '位置丢失恢复物品', placement: { cellKey } });
    const fileId = await upload(1);
    const bound = await client.post(`/items/${String(item.id)}/photos`, {
      body: { fileIds: [fileId] },
      idempotencyKey: `pr1-03-photo-${String(item.id)}`,
    });
    expect(bound.status).toBe(200);
    const beforeRestock = await currentItem(String(item.id));
    const restock = await client.post(`/items/${String(item.id)}/inventory/restock`, {
      body: { amount: 2, batchNo: 'PR103-RESTORE-LOT', note: '恢复前批次' },
      ifMatch: String(beforeRestock.version),
      idempotencyKey: `pr1-03-restore-stock-${String(item.id)}`,
    });
    expect(restock.status).toBe(200);
    const modelId = await seedModel();
    const beforeModel = await currentItem(String(item.id));
    const patched = await client.patch(`/items/${String(item.id)}/model`, {
      body: { modelId, revision: 1 },
      ifMatch: String(beforeModel.version),
      idempotencyKey: `pr1-03-restore-model-${String(item.id)}`,
    });
    expect(patched.status).toBe(200);
    const beforeDelete = await currentItem(String(item.id));
    const deleted = await client.delete(`/items/${String(item.id)}`, { ifMatch: String(beforeDelete.version) });
    expect(deleted.status).toBe(200);

    const cabinet = await client.get<{ cabinet: { version: number } }>(`/cabinets/${cabinetId}`);
    expect(cabinet.status).toBe(200);
    const deletedCabinet = await client.delete(`/cabinets/${cabinetId}?strategy=inbox`, {
      ifMatch: `W/"${cabinet.body.cabinet.version}"`,
    });
    expect([200, 204]).toContain(deletedCabinet.status);

    const restored = await client.post<{ item: Record<string, unknown> }>(`/items/${String(item.id)}/restore`, { body: {} });
    expect([200, 204]).toContain(restored.status);
    const detail = await currentItem(String(item.id));
    // 恢复成功且照片/模型绑定/库存/批次等原数据完整保留；位置丢失分支另见 it（已转正）。
    expect((detail.photos as unknown[]).length).toBe(1);
    expect((detail.model as { modelId: string }).modelId).toBe(modelId);
    expect((detail.inventory as { remaining: number }).remaining).toBeGreaterThanOrEqual(2);
    expect((detail.lots as unknown[]).length).toBeGreaterThanOrEqual(1);

    // 同名同位置恢复：新物品使用同一名称/位置，恢复后两者并存（不同 id）。
    const { cellKey: cell2 } = await cabinetWithCell();
    const first = await createItem({ name: '同名恢复物品', placement: { cellKey: cell2 } });
    await client.delete(`/items/${String(first.id)}`, { ifMatch: String(first.version) });
    const second = await createItem({ name: '同名恢复物品', placement: { cellKey: cell2 } });
    const restoreFirst = await client.post(`/items/${String(first.id)}/restore`, { body: {} });
    expect([200, 204]).toContain(restoreFirst.status);
    const list = await client.get<{ items: Array<{ id: string; name: string }> }>('/items?q=同名恢复物品&limit=50');
    expect(list.status).toBe(200);
    const ids = list.body.items.filter((entry) => entry.name === '同名恢复物品').map((entry) => entry.id);
    expect(ids).toContain(String(first.id));
    expect(ids).toContain(String(second.id));
  });

  it('原位置（柜体/格位）已删除后恢复 → 清位置回待归位（item_moves.reason=inbox_restore）', async () => {
    const { cabinetId, cellKey } = await cabinetWithCell();
    const item = await createItem({ name: '位置丢失缺陷物品', placement: { cellKey } });
    await client.delete(`/items/${String(item.id)}`, { ifMatch: String(item.version) });
    const cabinet = await client.get<{ cabinet: { version: number } }>(`/cabinets/${cabinetId}`);
    const deletedCabinet = await client.delete(`/cabinets/${cabinetId}?strategy=inbox`, {
      ifMatch: `W/"${cabinet.body.cabinet.version}"`,
    });
    expect([200, 204]).toContain(deletedCabinet.status);
    const restored = await client.post(`/items/${String(item.id)}/restore`, { body: {} });
    expect([200, 204]).toContain(restored.status);
    const detail = await currentItem(String(item.id));
    expect(detail.cellKey ?? null).toBeNull();
    expect(detail.containerId ?? null).toBeNull();
  });
});

describe('PR1-03：照片上限/主图顺延/软删保留（REQ-1376/1385/1386/1389）', () => {
  it('10 张上限、删除主图后附图顺延、软删恢复保留照片', async () => {
    const item = await createItem({ name: '照片不变量物品' });
    const fileIds: string[] = [];
    for (let index = 0; index < 10; index += 1) fileIds.push(await upload(10 + index));
    const bound = await client.post<{ photos: Array<{ id: string; isPrimary: boolean; sortOrder: number }> }>(
      `/items/${String(item.id)}/photos`,
      { body: { fileIds }, idempotencyKey: `pr1-03-photos10-${String(item.id)}` },
    );
    expect(bound.status).toBe(200);
    expect(bound.body.photos.length).toBe(10);
    expect(bound.body.photos[0]!.isPrimary).toBe(true);
    expect(bound.body.photos[0]!.sortOrder).toBe(0);

    const extraFile = await upload(30);
    const eleventh = await client.post(`/items/${String(item.id)}/photos`, {
      body: { fileIds: [extraFile] },
      idempotencyKey: `pr1-03-photos11-${String(item.id)}`,
    });
    expect(eleventh.status).toBe(422);

    const firstPhotoId = bound.body.photos[0]!.id;
    const removed = await client.delete<{ photos: Array<{ id: string; isPrimary: boolean; sortOrder: number }> }>(
      `/items/${String(item.id)}/photos/${firstPhotoId}`,
    );
    expect(removed.status).toBe(200);
    expect(removed.body.photos[0]!.isPrimary).toBe(true);
    expect(removed.body.photos[0]!.sortOrder).toBe(0);

    const deleted = await client.delete(`/items/${String(item.id)}`, { ifMatch: String(removed.body.photos.length >= 0 ? await currentItem(String(item.id)).then((detail) => detail.version) : 1) });
    expect(deleted.status).toBe(200);
    const restored = await client.post(`/items/${String(item.id)}/restore`, { body: {} });
    expect([200, 204]).toContain(restored.status);
    const afterRestore = await currentItem(String(item.id));
    expect((afterRestore.photos as unknown[]).length).toBe(9);
  });
});

describe('PR1-03：库存版本与幂等（PR1-03 验收口径）', () => {
  it('首次补货初始化库存、version 递增、同 Idempotency-Key 重放不重复扣减/增加', async () => {
    const item = await createItem({ name: '库存幂等物品', quantity: 5 });
    const version = Number((await currentItem(String(item.id))).version);
    const body = { amount: 3, batchNo: 'PR103-LOT', note: 'PR1-03' };
    const restock = await client.post<{ inventory: { total: number; remaining: number; version: number }; version: number }>(
      `/items/${String(item.id)}/inventory/restock`,
      { body, ifMatch: String(version), idempotencyKey: `pr1-03-restock-${String(item.id)}` },
    );
    expect(restock.status).toBe(200);
    expect(restock.body.inventory.total).toBe(8);
    expect(restock.body.inventory.remaining).toBe(8);
    expect(restock.body.version).toBe(version + 1);

    const replay = await client.post<{ inventory: { remaining: number }; version: number }>(
      `/items/${String(item.id)}/inventory/restock`,
      { body, ifMatch: String(version), idempotencyKey: `pr1-03-restock-${String(item.id)}` },
    );
    expect(replay.status).toBe(200);
    expect(replay.body.inventory.remaining).toBe(8);
    expect(replay.body.version).toBe(version + 1);
  });
});
