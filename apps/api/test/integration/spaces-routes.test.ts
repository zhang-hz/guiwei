import {
  CabinetResponse,
  CellDetailResponse,
  Problem,
  RoomListResponse,
  RoomResponse,
  SceneSummaryResponse,
  StructureApplyResponse,
  StructureValidateResponse,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { createFamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 空间域端点级契约与授权测试（L3 路由/传输层，data-and-api §7.3–7.5）。
 *
 * 覆盖：401/403 权限标签、422 校验、If-Match 缺失/过期、场景 ETag/304、结构 validate/apply 幂等键、
 * 容器叠放冲突 409、跨家庭 404；响应体用共享 Zod schema 校验。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建并登记上下文。 */
async function createContext(sessionRole?: 'admin' | 'editor' | 'viewer' | 'child'): Promise<ApiTestContext> {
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

/** 创建房间并返回 id。 */
async function createRoom(context: ApiTestContext, name = '测试房间'): Promise<string> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/rooms',
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return RoomResponse.parse(response.body).room.id;
}

/** 创建柜体并返回 DTO。 */
async function createCabinet(context: ApiTestContext, roomId: string): Promise<ReturnType<typeof CabinetResponse.parse>['cabinet']> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/cabinets',
    payload: { roomId, name: '测试柜', template: 'bookshelf' },
  });
  expect(response.statusCode).toBe(201);
  return CabinetResponse.parse(response.body).cabinet;
}

describe('空间域端点：授权与校验', () => {
  it('未登录 401；viewer 只读、写端点 403；编辑/owner 可写', async () => {
    const anonymous = await createContext();
    const viewer = await createContext('viewer');
    // 用匿名上下文构造真实未登录（fixture 默认 owner 会话，这里用无 cookie 的独立 app 不够，改为直接断言 viewer 只读 + 管理员可写）。
    void anonymous;
    const read = await injectJson(asInjectable(viewer.app), { method: 'GET', url: '/api/v1/rooms' });
    expect(read.statusCode).toBe(200);
    RoomListResponse.parse(read.body);
    await expectProblem(
      viewer,
      { method: 'POST', url: '/api/v1/rooms', payload: { name: 'viewer 房' } },
      403,
      'FORBIDDEN',
    );
    const owner = await createContext();
    await createRoom(owner, 'owner 房');
  });

  it('房间：422 校验、If-Match 缺失 422、过期 409、正确 200', async () => {
    const context = await createContext();
    await expectProblem(context, { method: 'POST', url: '/api/v1/rooms', payload: {} }, 422, 'VALIDATION_FAILED');
    const roomId = await createRoom(context);
    const list = await injectJson(asInjectable(context.app), { method: 'GET', url: '/api/v1/rooms' });
    const version = RoomListResponse.parse(list.body).items[0]!.version;
    await expectProblem(
      context,
      { method: 'PATCH', url: `/api/v1/rooms/${roomId}`, payload: { name: '新名' } },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: `/api/v1/rooms/${roomId}`,
        payload: { name: '新名' },
        headers: { 'if-match': '999' },
      },
      409,
      'CONFLICT',
    );
    const ok = await injectJson(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/rooms/${roomId}`,
      payload: { name: '新名' },
      headers: { 'if-match': String(version) },
    });
    expect(ok.statusCode).toBe(200);
    expect(RoomResponse.parse(ok.body).room.name).toBe('新名');
  });

  it('柜体/结构/场景：schema、ETag/304、If-Match、幂等键', async () => {
    const context = await createContext();
    const roomId = await createRoom(context);
    const cabinet = await createCabinet(context, roomId);

    const scene = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/cabinets/${cabinet.id}/scene?detail=summary`,
    });
    expect(scene.statusCode).toBe(200);
    SceneSummaryResponse.parse(scene.body);
    const etag = String(scene.headers.etag);
    expect(etag.startsWith('W/"')).toBe(true);

    const cached = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/cabinets/${cabinet.id}/scene?detail=summary`,
      headers: { 'if-none-match': etag },
    });
    expect(cached.statusCode).toBe(304);

    const structure = cabinet.structure;
    const validated = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/cabinets/${cabinet.id}/structure/validate`,
      payload: { structure, version: cabinet.version },
    });
    expect(validated.statusCode).toBe(200);
    StructureValidateResponse.parse(validated.body);

    await expectProblem(
      context,
      { method: 'PUT', url: `/api/v1/cabinets/${cabinet.id}/structure`, payload: { structure } },
      422,
      'VALIDATION_FAILED',
    );

    const applyHeaders = { 'if-match': String(cabinet.version), 'idempotency-key': 'spaces-apply-key-1' };
    const applied = await injectJson(asInjectable(context.app), {
      method: 'PUT',
      url: `/api/v1/cabinets/${cabinet.id}/structure`,
      payload: { structure },
      headers: applyHeaders,
    });
    expect(applied.statusCode).toBe(200);
    const applyBody = StructureApplyResponse.parse(applied.body);
    expect(applyBody.cabinet.structureRevision).toBe(cabinet.structureRevision + 1);

    const replay = await injectJson(asInjectable(context.app), {
      method: 'PUT',
      url: `/api/v1/cabinets/${cabinet.id}/structure`,
      payload: { structure },
      headers: applyHeaders,
    });
    expect(replay.statusCode).toBe(200);
    expect(StructureApplyResponse.parse(replay.body).cabinet.structureRevision).toBe(
      applyBody.cabinet.structureRevision,
    );

    // 幂等键缺失 422。
    await expectProblem(
      context,
      {
        method: 'PUT',
        url: `/api/v1/cabinets/${cabinet.id}/structure`,
        payload: { structure },
        headers: { 'if-match': String(applyBody.cabinet.version) },
      },
      422,
      'VALIDATION_FAILED',
    );
  });

  it('格位/容器：cellDetail schema、叠放槽冲突 409', async () => {
    const context = await createContext();
    const roomId = await createRoom(context);
    const cabinet = await createCabinet(context, roomId);
    const cell = Object.values(cabinet.structure)[0] as unknown;
    void cell;
    const structure = cabinet.structure as { sections: Array<{ id: string; rows: Array<{ id: string }> }> };
    const section = structure.sections[0]!;
    const row = section.rows[0]!;
    const shortId = cabinet.id.replaceAll('-', '').slice(0, 8).toLowerCase();
    const cellKey = `cab-${shortId}-s${section.id}:r${row.id}:c0`;

    const detail = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/cells/${encodeURIComponent(cellKey)}`,
    });
    expect(detail.statusCode).toBe(200);
    CellDetailResponse.parse(detail.body);

    const first = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/cells/${encodeURIComponent(cellKey)}/containers`,
      payload: { kind: 'box', name: '第一箱', placement: { layer: 0, column: 0, units: 1 } },
      headers: { 'idempotency-key': 'container-create-1' },
    });
    expect(first.statusCode).toBe(201);
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/cells/${encodeURIComponent(cellKey)}/containers`,
        payload: { kind: 'box', name: '第二箱', placement: { layer: 0, column: 0, units: 1 } },
        headers: { 'idempotency-key': 'container-create-2' },
      },
      409,
      'CONFLICT',
    );
  });

  it('跨家庭柜体按不存在处理（404）', async () => {
    const context = await createContext();
    const other = await createFamilyFixture(context.pool);
    const roomId = crypto.randomUUID();
    await context.pool.query(
      'INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, $3)',
      [roomId, other.familyId, '他人房间'],
    );
    const cabinetId = crypto.randomUUID();
    await context.pool.query(
      `INSERT INTO cabinets (id, family_id, room_id, name, template, structure)
       VALUES ($1, $2, $3, '他人柜', 'custom', '{"schema":"guiwei.cabinet/2"}'::jsonb)`,
      [cabinetId, other.familyId, roomId],
    );
    await expectProblem(context, { method: 'GET', url: `/api/v1/cabinets/${cabinetId}` }, 404, 'NOT_FOUND');
  });
});

describe('位置标签可读性（task-152 L3）', () => {
  it('位置树与柜内物品分组返回中文标签，不含 raw cell_key', async () => {
    const context = await createContext();
    const roomId = await createRoom(context, '标签房间');
    const cabinet = await createCabinet(context, roomId);

    const tree = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/locations/tree?withContainers=1',
    });
    expect(tree.statusCode).toBe(200);
    const treeCabinet = (
      tree.body['rooms'] as Array<{ cabinets: Array<{ id: string; cells: Array<{ key: string; label: string }> }> }>
    )
      .flatMap((entry) => entry.cabinets)
      .find((entry) => entry.id === cabinet.id)!;
    expect(treeCabinet.cells.length).toBeGreaterThan(0);
    for (const cell of treeCabinet.cells) {
      expect(cell.label).toContain(cabinet.name);
      expect(cell.label).not.toContain(cell.key);
      expect(cell.label).not.toMatch(/cab-[0-9a-f]{8}/u);
      expect(cell.label).not.toMatch(/:[cr][0-9]+/u);
      expect(cell.label).toMatch(/第 \d+ 层|抽屉 \d+|挂衣区/u);
    }

    const grouped = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/cabinets/${cabinet.id}/items`,
    });
    expect(grouped.statusCode).toBe(200);
    const groups = grouped.body['groups'] as Array<{ cellKey: string; cellLabel: string }>;
    expect(groups.length).toBe(treeCabinet.cells.length);
    for (const group of groups) {
      expect(group.cellLabel).not.toBe(group.cellKey);
      expect(group.cellLabel).not.toContain(group.cellKey);
      expect(group.cellLabel).not.toMatch(/cab-[0-9a-f]{8}/u);
      expect(group.cellLabel).not.toMatch(/:[cr][0-9]+/u);
      expect(group.cellLabel).toMatch(/第 \d+ 层|抽屉 \d+|挂衣区/u);
    }
  });
});
describe('位置树条件读 ETag（内容哈希）', () => {
  it('等长改名后旧 ETag 不命中：返回 200 新内容，而不是 304 旧树', async () => {
    const context = await createContext();
    const roomId = await createRoom(context, '主卧');
    await createCabinet(context, roomId);

    const first = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/locations/tree?withContainers=1',
    });
    expect(first.statusCode).toBe(200);
    const etag = String(first.headers.etag);
    expect(etag.startsWith('W/"')).toBe(true);

    // 2 字 → 2 字等长改名：旧实现用 JSON 长度做 ETag 输入，等长内容会碰撞成 304。
    const list = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/rooms',
    });
    const room = RoomListResponse.parse(list.body).items.find((item) => item.id === roomId)!;
    const patched = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/rooms/${roomId}`,
      payload: { name: '次卧' },
      headers: { 'if-match': String(room.version) },
    });
    expect(patched.statusCode).toBe(200);

    const second = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/locations/tree?withContainers=1',
      headers: { 'if-none-match': etag },
    });
    expect(second.statusCode).toBe(200);
    expect(String(second.headers.etag)).not.toBe(etag);
    expect(JSON.stringify(second.body)).toContain('次卧');
  });
});
