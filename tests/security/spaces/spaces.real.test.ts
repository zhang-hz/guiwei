/**
 * 空间域真实链路行为用例（P3b：房间/柜体/结构迁移/容器/场景/位置树）。
 *
 * 链路：真实 PostgreSQL（本机 5432 SSH 隧道，仓库外 secrets）+ 真实 HTTP 监听 + 数据库 Cookie 会话；
 * 业务行为全部经 HTTP 驱动，夹具仅用于创建可控身份与会话（复用 apps/api/test/support 真实链路上下文）。
 *
 * 与 backend-core 的分工：后端 L2/L3 已覆盖服务层不变量与端点契约；本套从 qa 视角补：
 * 权限矩阵读/写面、If-Match 版本语义、结构 A→B→A 格位守恒与迁移摘要、幂等重放、并发 CAS 表象、
 * 场景 ETag 缓存、跨家庭 404、容量只展示口径。
 *
 * 运行（仓库根目录，先确保 dev DB 隧道已建立；集成测试走根命令/锁，避免并发）：
 *   pnpm -w exec vitest run --config tests/security/spaces/vitest.spaces.config.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createClientForToken,
  createMemberSession,
  createRealApiContext,
  createSession,
  type RealApiContext,
} from '../../../apps/api/test/support/real-link-api-context.ts';
import type { ApiClient } from '../../helpers/api-client.ts';

let context: RealApiContext;
let ownerClient: ApiClient;
let viewerClient: ApiClient;
let ownerSession: { sessionId: string; token: string };

/** 读取 Problem.code。 */
function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

beforeAll(async () => {
  context = await createRealApiContext();
  ownerSession = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  ownerClient = createClientForToken(context, ownerSession.token);
  const viewer = await createMemberSession(context, 'viewer');
  viewerClient = createClientForToken(context, viewer.token);
}, 180_000);

afterAll(async () => {
  await context?.close();
});

/** 创建房间，返回 room DTO。 */
async function createRoom(client: ApiClient, name: string): Promise<Record<string, unknown>> {
  const response = await client.post<{ room: Record<string, unknown> }>('/rooms', { body: { name } });
  expect(response.status).toBe(201);
  return response.body.room;
}

/** 创建柜体，返回 cabinet DTO。 */
async function createCabinet(
  client: ApiClient,
  roomId: string,
  template = 'bookshelf',
): Promise<Record<string, unknown>> {
  const response = await client.post<{ cabinet: Record<string, unknown> }>('/cabinets', {
    body: { roomId, name: '真实链路柜体', template },
  });
  expect(response.status).toBe(201);
  return response.body.cabinet;
}

/** 读取柜体场景（summary）。 */
async function getSceneSummary(client: ApiClient, cabinetId: string): Promise<Record<string, unknown>> {
  const response = await client.get<Record<string, unknown>>(`/cabinets/${cabinetId}/scene?detail=summary`);
  expect(response.status).toBe(200);
  return response.body;
}

/** 场景格位 key 集合（升序，便于比较 A→B→A 守恒）。 */
function cellKeysOf(scene: Record<string, unknown>): string[] {
  const cells = (scene.cells as Array<{ key: string }>) ?? [];
  return cells.map((cell) => cell.key).sort();
}

/** 构造 B 结构：删除最后一个分区最后一行，并把其高度比例并入该分区第一行。 */
function removeLastRow(structure: Record<string, unknown>): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(structure)) as {
    sections: Array<{ rows: Array<{ heightRatio: number }> }>;
  };
  const section = cloned.sections[cloned.sections.length - 1]!;
  expect(section.rows.length).toBeGreaterThan(1);
  const removed = section.rows.pop()!;
  section.rows[0]!.heightRatio += removed.heightRatio;
  return cloned as unknown as Record<string, unknown>;
}

describe('真实链路：房间', () => {
  it('房间 CRUD、排序、If-Match 缺失/过期/正确、viewer 只读', async () => {
    const roomA = await createRoom(ownerClient, '客厅');
    const roomB = await createRoom(ownerClient, '书房');
    const list = await ownerClient.get<{ items: Array<Record<string, unknown>> }>('/rooms');
    expect(list.status).toBe(200);
    const ids = list.body.items.map((room) => room.id);
    expect(ids).toEqual(expect.arrayContaining([roomA.id, roomB.id]));

    const missingMatch = await ownerClient.patch(`/rooms/${roomA.id}`, { body: { name: '客厅2' } });
    expect(missingMatch.status).toBe(422);
    expect(codeOf(missingMatch)).toBe('VALIDATION_FAILED');

    const stale = await ownerClient.patch(`/rooms/${roomA.id}`, {
      body: { name: '客厅2' },
      ifMatch: '999',
    });
    expect(stale.status).toBe(409);
    expect(codeOf(stale)).toBe('CONFLICT');

    const patched = await ownerClient.patch<{ room: Record<string, unknown> }>(`/rooms/${roomA.id}`, {
      body: { name: '客厅2' },
      ifMatch: String(roomA.version),
    });
    expect(patched.status).toBe(200);
    expect(patched.body.room.name).toBe('客厅2');

    const viewerWrite = await viewerClient.post('/rooms', { body: { name: 'viewer 房' } });
    expect(viewerWrite.status).toBe(403);
    expect(codeOf(viewerWrite)).toBe('FORBIDDEN');

    // 排序 ids 必须为全集（乱序提交合法；缺少元素 → 409 冲突）。
    const reordered = await ownerClient.post<{ items: Array<{ id: string }> }>('/rooms/reorder', {
      body: { ids: [roomB.id, roomA.id] },
    });
    expect(reordered.status).toBe(200);
    const partial = await ownerClient.post('/rooms/reorder', { body: { ids: [roomA.id] } });
    expect(partial.status).toBe(409);
    expect(['CONFLICT', 'STACK_CONFLICT']).toContain(codeOf(partial));
  });

  it('删除非空房间 409；删除空房间成功', async () => {
    const room = await createRoom(ownerClient, '有柜房间');
    await createCabinet(ownerClient, String(room.id));
    const nonEmpty = await ownerClient.delete(`/rooms/${room.id}`, { ifMatch: String(room.version) });
    expect(nonEmpty.status).toBe(409);
    expect(['ROOM_NOT_EMPTY', 'CONFLICT']).toContain(codeOf(nonEmpty));

    const empty = await createRoom(ownerClient, '空房间');
    const deleted = await ownerClient.delete(`/rooms/${empty.id}`, { ifMatch: String(empty.version) });
    expect(deleted.status).toBe(204);
  });
});

describe('真实链路：柜体、场景与位置树', () => {
  it('柜体创建后场景 summary/full 字段完整，ETag 命中 304', async () => {
    const room = await createRoom(ownerClient, '场景房间');
    const cabinet = await createCabinet(ownerClient, String(room.id));
    const summary = await getSceneSummary(ownerClient, String(cabinet.id));
    expect(summary.cabinet).toBeTruthy();
    expect(Array.isArray(summary.cells)).toBe(true);
    expect(summary.counts).toBeTruthy();
    expect(typeof summary.generatedAt).toBe('string');

    const scene = await ownerClient.get<Record<string, unknown>>(`/cabinets/${cabinet.id}/scene?detail=full`);
    expect(scene.status).toBe(200);
    const etag = scene.headers.get('etag');
    expect(etag).toMatch(/^W\/".+"$/u);

    const cached = await ownerClient.get(`/cabinets/${cabinet.id}/scene?detail=full`, {
      ifNoneMatch: etag ?? undefined,
    });
    expect(cached.status).toBe(304);

    const list = await ownerClient.get<{ items: Array<Record<string, unknown>> }>(
      `/cabinets?roomId=${String(room.id)}`,
    );
    expect(list.status).toBe(200);
    expect(list.body.items.some((item) => item.id === cabinet.id)).toBe(true);

    const tree = await ownerClient.get<Record<string, unknown>>('/locations/tree');
    expect(tree.status).toBe(200);
    const serialized = JSON.stringify(tree.body);
    expect(serialized).toContain(String(room.id));
    expect(serialized).toContain(String(cabinet.id));

    const viewerScene = await viewerClient.get(`/cabinets/${cabinet.id}/scene?detail=summary`);
    expect(viewerScene.status).toBe(200);
  });

  it('容量只展示：容器/格位 capacity 带 displayOnly=true，容量不参与裁决', async () => {
    const room = await createRoom(ownerClient, '容量房间');
    const cabinet = await createCabinet(ownerClient, String(room.id));
    const summary = await getSceneSummary(ownerClient, String(cabinet.id));
    const cells = (summary.cells as Array<{ capacity?: { displayOnly?: boolean } }>) ?? [];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      if (cell.capacity) expect(cell.capacity.displayOnly).toBe(true);
    }
  });
});

describe('真实链路：结构 validate/apply 与迁移守恒', () => {
  it('validate→apply→幂等重放；A→B→A 格位集合守恒且迁移计数一致', async () => {
    const room = await createRoom(ownerClient, '结构房间');
    const cabinet = await createCabinet(ownerClient, String(room.id));
    const structureA = cabinet.structure as Record<string, unknown>;
    const sceneA = await getSceneSummary(ownerClient, String(cabinet.id));
    const keysA = cellKeysOf(sceneA);

    const validated = await ownerClient.post<Record<string, unknown>>(
      `/cabinets/${cabinet.id}/structure/validate`,
      { body: { structure: structureA, version: cabinet.version } },
    );
    expect(validated.status).toBe(200);
    expect(validated.body.ok).toBe(true);

    const applyHeaders = {
      ifMatch: String(cabinet.version),
      idempotencyKey: `spaces-apply-a-${String(cabinet.id)}`,
    };
    const applied = await ownerClient.put<Record<string, unknown>>(`/cabinets/${cabinet.id}/structure`, {
      body: { structure: structureA },
      ...applyHeaders,
    });
    expect(applied.status).toBe(200);
    const appliedBody = applied.body as {
      cabinet: { structureRevision: number; version: number };
      cells: Array<{ key: string }>;
      migration: { kept: number; added: number; removed: number };
    };
    expect(appliedBody.cabinet.structureRevision).toBe(Number(cabinet.structureRevision) + 1);
    expect(appliedBody.migration.kept + appliedBody.migration.added).toBe(keysA.length);

    const replay = await ownerClient.put<Record<string, unknown>>(`/cabinets/${cabinet.id}/structure`, {
      body: { structure: structureA },
      ...applyHeaders,
    });
    expect(replay.status).toBe(200);
    expect((replay.body as { cabinet: { structureRevision: number } }).cabinet.structureRevision).toBe(
      appliedBody.cabinet.structureRevision,
    );

    // A→B：删除一行后格位减少，removed>0；B→A 后格位集合恢复。
    const structureB = removeLastRow(structureA);
    const appliedB = await ownerClient.put<Record<string, unknown>>(`/cabinets/${cabinet.id}/structure`, {
      body: { structure: structureB },
      ifMatch: String(appliedBody.cabinet.version),
      idempotencyKey: `spaces-apply-b-${String(cabinet.id)}`,
    });
    expect(appliedB.status).toBe(200);
    const appliedBBody = appliedB.body as {
      cabinet: { structureRevision: number; version: number };
      cells: Array<{ key: string }>;
      migration: { removed: number; added: number };
    };
    expect(appliedBBody.migration.removed).toBeGreaterThan(0);
    const keysB = appliedBBody.cells.map((cell) => cell.key).sort();
    expect(keysB.length).toBeLessThan(keysA.length);

    const appliedBack = await ownerClient.put<Record<string, unknown>>(`/cabinets/${cabinet.id}/structure`, {
      body: { structure: structureA },
      ifMatch: String(appliedBBody.cabinet.version),
      idempotencyKey: `spaces-apply-back-${String(cabinet.id)}`,
    });
    expect(appliedBack.status).toBe(200);
    const sceneBack = await getSceneSummary(ownerClient, String(cabinet.id));
    expect(cellKeysOf(sceneBack)).toEqual(keysA);

    // 过期 If-Match / 缺幂等键的失败语义。
    const staleApply = await ownerClient.put(`/cabinets/${cabinet.id}/structure`, {
      body: { structure: structureA },
      ifMatch: String(cabinet.version),
      idempotencyKey: `spaces-stale-${String(cabinet.id)}`,
    });
    expect(staleApply.status).toBe(409);
    expect(['CONFLICT', 'STRUCTURE_CONFLICT']).toContain(codeOf(staleApply));

    const missingIdem = await ownerClient.put(`/cabinets/${cabinet.id}/structure`, {
      body: { structure: structureA },
      ifMatch: String((appliedBack.body as { cabinet: { version: number } }).cabinet.version),
    });
    expect(missingIdem.status).toBe(422);
  });

  it('并发结构 apply：同一 If-Match 仅一个成功，其余 409（CAS 表象）', async () => {
    const room = await createRoom(ownerClient, '并发房间');
    const cabinet = await createCabinet(ownerClient, String(room.id));
    const structure = cabinet.structure as Record<string, unknown>;
    const [first, second] = await Promise.all([
      ownerClient.put<Record<string, unknown>>(`/cabinets/${cabinet.id}/structure`, {
        body: { structure },
        ifMatch: String(cabinet.version),
        idempotencyKey: `spaces-cas-1-${String(cabinet.id)}`,
      }),
      ownerClient.put<Record<string, unknown>>(`/cabinets/${cabinet.id}/structure`, {
        body: { structure },
        ifMatch: String(cabinet.version),
        idempotencyKey: `spaces-cas-2-${String(cabinet.id)}`,
      }),
    ]);
    const statuses = [first.status, second.status].sort((left, right) => left - right);
    expect(statuses).toEqual([200, 409]);
    const conflict = first.status === 409 ? first : second;
    expect(['CONFLICT', 'STRUCTURE_CONFLICT']).toContain(codeOf(conflict));
  });
});

describe('真实链路：容器与跨家庭', () => {
  it('容器创建/叠放冲突/排序/placement/move/删除，viewer 写 403', async () => {
    const room = await createRoom(ownerClient, '容器房间');
    const cabinet = await createCabinet(ownerClient, String(room.id));
    const scene = await getSceneSummary(ownerClient, String(cabinet.id));
    const cellKeys = cellKeysOf(scene);
    const cellKey = cellKeys[0]!;

    const first = await ownerClient.post<{ container: Record<string, unknown> }>(
      `/cells/${encodeURIComponent(cellKey)}/containers`,
      {
        body: { kind: 'box', name: '第一箱', placement: { layer: 0, column: 0, units: 1 } },
        idempotencyKey: `container-1-${String(cabinet.id)}`,
      },
    );
    expect(first.status).toBe(201);
    const container = first.body.container;

    const conflict = await ownerClient.post(`/cells/${encodeURIComponent(cellKey)}/containers`, {
      body: { kind: 'box', name: '冲突箱', placement: { layer: 0, column: 0, units: 1 } },
      idempotencyKey: `container-conflict-${String(cabinet.id)}`,
    });
    expect(conflict.status).toBe(409);

    const second = await ownerClient.post<{ container: Record<string, unknown> }>(
      `/cells/${encodeURIComponent(cellKey)}/containers`,
      {
        body: { kind: 'box', name: '第二箱', placement: { layer: 0, column: 1, units: 1 } },
        idempotencyKey: `container-2-${String(cabinet.id)}`,
      },
    );
    expect(second.status).toBe(201);
    const secondId = String(second.body.container.id);

    const detail = await ownerClient.get<{ containers: Array<{ id: string }> }>(
      `/cells/${encodeURIComponent(cellKey)}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.containers.length).toBe(2);

    const reordered = await ownerClient.patch(`/cells/${encodeURIComponent(cellKey)}/containers/order`, {
      body: { ids: [secondId, String(container.id)] },
      idempotencyKey: `container-order-${String(cabinet.id)}`,
    });
    expect(reordered.status).toBe(200);

    // 整体移动：把第二个容器移动到相邻格位（If-Match + 幂等键必填）；
    // 排序可能递增容器版本，移动前重新读取当前版本。
    expect(cellKeys.length).toBeGreaterThan(1);
    const otherCellKey = cellKeys[1]!;
    const secondCurrent = await ownerClient.get<{ container: { version: number } }>(
      `/containers/${secondId}`,
    );
    expect(secondCurrent.status).toBe(200);
    const moved = await ownerClient.post(`/containers/${secondId}/move`, {
      body: { to: { cellKey: otherCellKey } },
      ifMatch: String(secondCurrent.body.container.version),
      idempotencyKey: `container-move-${String(cabinet.id)}`,
    });
    expect(moved.status).toBe(200);
    const otherCellDetail = await ownerClient.get<{ containers: Array<{ id: string }> }>(
      `/cells/${encodeURIComponent(otherCellKey)}`,
    );
    expect(otherCellDetail.status).toBe(200);
    expect(otherCellDetail.body.containers.some((entry) => entry.id === secondId)).toBe(true);

    // 第二个容器移走后，原格位 col1 空出；把第一个容器 placement 移到该列（先取最新版本）。
    const firstCurrent = await ownerClient.get<{ container: { version: number } }>(
      `/containers/${String(container.id)}`,
    );
    expect(firstCurrent.status).toBe(200);
    const placed = await ownerClient.patch(`/containers/${String(container.id)}/placement`, {
      body: { layer: 0, column: 1, units: 1 },
      ifMatch: String(firstCurrent.body.container.version),
    });
    expect(placed.status).toBe(200);

    const viewerCreate = await viewerClient.post(`/cells/${encodeURIComponent(cellKey)}/containers`, {
      body: { kind: 'box', name: 'viewer 箱' },
      idempotencyKey: `container-viewer-${String(cabinet.id)}`,
    });
    expect(viewerCreate.status).toBe(403);

    // placement 后版本已递增：重新读取再删除（软删）。
    const current = await ownerClient.get<{ container: { version: number } }>(
      `/containers/${String(container.id)}`,
    );
    expect(current.status).toBe(200);
    const deleted = await ownerClient.delete(`/containers/${String(container.id)}`, {
      ifMatch: String(current.body.container.version),
    });
    expect([200, 204]).toContain(deleted.status);
  });

  it('跨家庭柜体/场景按不存在处理（404，不泄露存在性）', async () => {
    const otherFamily = {
      familyId: crypto.randomUUID(),
      userId: crypto.randomUUID(),
    };
    await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
      otherFamily.userId,
      `other-${otherFamily.userId.slice(0, 8)}`,
      '其他家庭',
    ]);
    await context.pool.query('INSERT INTO families (id, name, owner_user_id) VALUES ($1, $2, $3)', [
      otherFamily.familyId,
      '他人家庭',
      otherFamily.userId,
    ]);
    const roomId = crypto.randomUUID();
    await context.pool.query('INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, $3)', [
      roomId,
      otherFamily.familyId,
      '他人房间',
    ]);
    const cabinetId = crypto.randomUUID();
    await context.pool.query(
      `INSERT INTO cabinets (id, family_id, room_id, name, template, structure)
       VALUES ($1, $2, $3, '他人柜', 'custom', '{"schema":"guiwei.cabinet/2"}'::jsonb)`,
      [cabinetId, otherFamily.familyId, roomId],
    );

    const cabinet = await ownerClient.get(`/cabinets/${cabinetId}`);
    expect(cabinet.status).toBe(404);
    expect(codeOf(cabinet)).toBe('NOT_FOUND');
    const scene = await ownerClient.get(`/cabinets/${cabinetId}/scene?detail=summary`);
    expect(scene.status).toBe(404);
  });
});
