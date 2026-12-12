/**
 * 检索真实链路行为用例（P3g）：`/search`、`/search/suggest`、AI hybrid 降级与索引可见性。
 *
 * 链路：真实 PostgreSQL + 真实 HTTP 监听 + 数据库 Cookie 会话；索引由 items 真实写入后经
 * `IndexService.reindexItem`（与 worker `search.index.item` handler 同核心）执行，不伪造业务数据。
 * 覆盖：中文/模糊/过滤/收藏/状态、游标分页、SearchHit 字段与位置补水、空态建议、写后可见性
 * （创建/改名/软删/恢复）、双家庭隔离、鉴权、限流 429 + Retry-After、AI 关闭时 keyword 降级。
 *
 * 运行：
 *   pnpm -w exec vitest run --config tests/security/search/vitest.search.config.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createClientForToken,
  createMemberSession,
  createRealApiContext,
  createSession,
  reindexItemForSearch,
  reindexItemsForSearch,
  type RealApiContext,
} from '../../../apps/api/test/support/real-link-api-context.ts';
import type { ApiClient } from '../../helpers/api-client.ts';

let context: RealApiContext;
let ownerClient: ApiClient;
let viewerClient: ApiClient;
let otherFamilyClient: ApiClient;

interface LocationFix {
  readonly roomId: string;
  readonly cabinetId: string;
  readonly cellKeys: readonly string[];
}

/** 房间 + 柜体 + 场景格位。 */
async function createCabinetWithCells(
  client: ApiClient,
  roomName: string,
  cabinetName: string,
): Promise<LocationFix> {
  const room = await client.post<{ room: { id: string } }>('/rooms', { body: { name: roomName } });
  expect(room.status).toBe(201);
  const cabinet = await client.post<{ cabinet: { id: string } }>('/cabinets', {
    body: { roomId: room.body.room.id, name: cabinetName, template: 'bookshelf' },
  });
  expect(cabinet.status).toBe(201);
  const scene = await client.get<{ cells: Array<{ key: string }> }>(
    `/cabinets/${cabinet.body.cabinet.id}/scene?detail=summary`,
  );
  expect(scene.status).toBe(200);
  return {
    roomId: room.body.room.id,
    cabinetId: cabinet.body.cabinet.id,
    cellKeys: scene.body.cells.map((cell) => cell.key),
  };
}

/** 创建物品（默认 inbox）。 */
async function createItem(client: ApiClient, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await client.post<{ item: Record<string, unknown> }>('/items', {
    body,
    idempotencyKey: `search-item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  expect(response.status).toBe(201);
  return response.body.item;
}

/** 读取物品最新版本。 */
async function itemVersion(itemId: string): Promise<number> {
  const response = await ownerClient.get<{ item: { version: number } }>(`/items/${itemId}`);
  expect(response.status).toBe(200);
  return response.body.item.version;
}

/** GET /search 便捷封装。 */
async function search(
  client: ApiClient,
  query: Record<string, string | number>,
): Promise<{
  status: number;
  body: {
    items: Array<Record<string, unknown>>;
    nextCursor: string | null;
    hasMore: boolean;
    mode: string;
    usedAI: boolean;
    suggestions: string[];
  };
  problem?: { code?: string };
  headers: Headers;
}> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) params.set(key, String(value));
  const response = await client.get<{
    items: Array<Record<string, unknown>>;
    nextCursor: string | null;
    hasMore: boolean;
    mode: string;
    usedAI: boolean;
    suggestions: string[];
  }>(`/search?${params.toString()}`);
  return response as never;
}

/** 查询入队 job。 */
async function searchJobs(itemId: string): Promise<Array<{ payload: { itemId: string; itemVersion: number } }>> {
  const result = await context.pool.query<{ payload: { itemId: string; itemVersion: number } }>(
    `SELECT payload FROM jobs WHERE type = 'search.index.item' AND family_id = $1 AND payload->>'itemId' = $2`,
    [context.family.familyId, itemId],
  );
  return result.rows;
}

let campingLightId: string;
let campingSpareId: string;
let passportId: string;
let kitchenKnifeId: string;
let bedroom: LocationFix;

beforeAll(async () => {
  context = await createRealApiContext();
  const owner = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  ownerClient = createClientForToken(context, owner.token);
  const viewer = await createMemberSession(context, 'viewer');
  viewerClient = createClientForToken(context, viewer.token);

  // 另一家庭（隔离断言）。
  const otherUserId = crypto.randomUUID();
  const otherFamilyId = crypto.randomUUID();
  await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    otherUserId,
    `other-search-${otherUserId.slice(0, 8)}`,
    '其他家庭',
  ]);
  await context.pool.query('INSERT INTO families (id, name, owner_user_id) VALUES ($1, $2, $3)', [
    otherFamilyId,
    '其他家庭',
    otherUserId,
  ]);
  const otherMemberId = crypto.randomUUID();
  await context.pool.query(
    'INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, $4)',
    [otherMemberId, otherFamilyId, otherUserId, 'owner'],
  );
  const otherSession = await createSession(context, {
    userId: otherUserId,
    familyId: otherFamilyId,
    memberId: otherMemberId,
    role: 'owner',
  });
  otherFamilyClient = createClientForToken(context, otherSession.token);
  bedroom = await createCabinetWithCells(ownerClient, '主卧', '主卧衣柜');
  const kitchen = await createCabinetWithCells(ownerClient, '厨房', '厨房吊柜');
  expect(bedroom.cellKeys.length).toBeGreaterThanOrEqual(2);

  const campingLight = await createItem(ownerClient, {
    name: '露营头灯',
    placement: { cellKey: bedroom.cellKeys[0]! },
    description: '露营打包用',
  });
  campingLightId = String(campingLight.id);
  const campingSpare = await createItem(ownerClient, {
    name: '露营备用灯',
    placement: { cellKey: bedroom.cellKeys[1]! },
  });
  campingSpareId = String(campingSpare.id);
  const passport = await createItem(ownerClient, { name: '护照' });
  passportId = String(passport.id);
  const knife = await createItem(ownerClient, {
    name: '厨房菜刀',
    placement: { cellKey: kitchen.cellKeys[0]! },
  });
  kitchenKnifeId = String(knife.id);

  // 收藏露营头灯（favorite 过滤用）。
  const favorite = await ownerClient.patch(`/items/${campingLightId}/favorite`, {
    body: { isFavorite: true },
  });
  expect(favorite.status).toBe(200);

  const results = await reindexItemsForSearch(context, [
    campingLightId,
    campingSpareId,
    passportId,
    kitchenKnifeId,
  ]);
  expect(results.every((result) => result === 'upserted')).toBe(true);
}, 180_000);

afterAll(async () => {
  await context?.close();
});

describe('真实链路：关键词/模糊检索与 SearchHit 字段', () => {
  it('中文关键词命中、SearchHit 位置/深链/状态/分数字段完整', async () => {
    const response = await search(ownerClient, { q: '露营' });
    expect(response.status).toBe(200);
    expect(response.body.usedAI).toBe(false);
    expect(['keyword', 'fuzzy', 'hybrid']).toContain(response.body.mode);
    expect(response.body.items.length).toBeGreaterThanOrEqual(2);
    const hit = response.body.items.find((item) => item.itemId === campingLightId);
    expect(hit).toBeDefined();
    expect(hit!.name).toBe('露营头灯');
    expect(hit!.status).toBe('stored');
    expect(hit!.thumbUrl).toBeNull();
    expect(typeof hit!.score).toBe('number');
    expect(hit!.score as number).toBeGreaterThan(0);
    expect(['name', 'alias', 'pinyin', 'fuzzy', 'semantic']).toContain(hit!.matchReason);
    expect(Array.isArray(hit!.matchedTerms)).toBe(true);
    expect((hit!.matchedTerms as string[]).length).toBeGreaterThan(0);
    const location = hit!.location as Record<string, unknown>;
    expect(location.roomId).toBe(bedroom.roomId);
    expect(location.cabinetId).toBe(bedroom.cabinetId);
    expect(String(location.pathText)).toContain('主卧');
    expect(String(hit!.deepLink)).toMatch(/^\/(?:cabinets\/|items\/)/u);
  });

  it('模糊/分词：查询「备用灯」「头灯」命中对应物品', async () => {
    for (const [term, expectedId] of [
      ['备用灯', campingSpareId],
      ['头灯', campingLightId],
    ] as const) {
      const response = await search(ownerClient, { q: term });
      expect(response.status).toBe(200);
      expect(response.body.items.map((item) => item.itemId)).toContain(expectedId);
    }
  });

  it('零结果 mode=empty 且不伪造命中', async () => {
    const response = await search(ownerClient, { q: '绝无此物xyz' });
    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
    expect(response.body.mode).toBe('empty');
    expect(response.body.hasMore).toBe(false);
    expect(response.body.nextCursor).toBeNull();
    expect(response.body.usedAI).toBe(false);
  });
});

describe('真实链路：过滤、收藏与游标分页', () => {
  it('房间/柜体/状态/收藏过滤', async () => {
    const byRoom = await search(ownerClient, { q: '露营', roomId: bedroom.roomId });
    expect(byRoom.status).toBe(200);
    expect(byRoom.body.items.length).toBeGreaterThanOrEqual(2);
    expect(byRoom.body.items.every((item) => (item.location as { roomId: string }).roomId === bedroom.roomId)).toBe(true);

    const byCabinet = await search(ownerClient, { q: '露营', cabinetId: bedroom.cabinetId });
    expect(byCabinet.body.items.length).toBeGreaterThanOrEqual(2);

    const byStatus = await search(ownerClient, { q: '露营', status: 'lost' });
    expect(byStatus.body.items).toEqual([]);
    expect(byStatus.body.mode).toBe('empty');

    const byFavorite = await search(ownerClient, { q: '露营', favorite: 1 });
    expect(byFavorite.status).toBe(200);
    expect(byFavorite.body.items.map((item) => item.itemId)).toEqual([campingLightId]);
    const notFavorite = await search(ownerClient, { q: '露营', favorite: 0 });
    expect(notFavorite.status).toBe(200);
    expect(notFavorite.body.items.map((item) => item.itemId)).toEqual([campingSpareId]);
  });

  it('limit=1 游标分页无重复、hasMore/nextCursor 正确', async () => {
    const first = await search(ownerClient, { q: '露营', limit: 1 });
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await search(ownerClient, {
      q: '露营',
      limit: 1,
      cursor: first.body.nextCursor!,
    });
    expect(second.status).toBe(200);
    expect(second.body.items).toHaveLength(1);
    expect(second.body.items[0]!.itemId).not.toBe(first.body.items[0]!.itemId);
    expect(second.body.hasMore).toBe(false);
    expect(second.body.nextCursor).toBeNull();
  });

  it('建议词接口返回 SuggestResponse 对象且不泄露跨家庭内容', async () => {
    const suggest = await ownerClient.get<{ suggestions: Array<{ text: string; type: string }> }>(
      '/search/suggest?q=露营',
    );
    expect(suggest.status).toBe(200);
    expect(Array.isArray(suggest.body.suggestions)).toBe(true);
    expect(suggest.body.suggestions.length).toBeGreaterThan(0);
    for (const suggestion of suggest.body.suggestions) {
      expect(typeof suggestion.text).toBe('string');
      expect(['history', 'alias', 'item', 'category']).toContain(suggestion.type);
    }
    const other = await otherFamilyClient.get<{ suggestions: unknown[] }>('/search/suggest?q=露营');
    expect(other.status).toBe(200);
    expect(other.body.suggestions).toEqual([]);
  });

  it('过滤后零结果返回 mode=empty', async () => {
    const response = await search(ownerClient, { q: '露营', status: 'lost' });
    expect(response.body.items).toEqual([]);
    expect(response.body.mode).toBe('empty');
  });

  it('favorite=1 只返回收藏项、favorite=0 排除收藏', async () => {
    const favorite = await search(ownerClient, { q: '露营', favorite: 1 });
    expect(favorite.body.items.map((item) => item.itemId)).toEqual([campingLightId]);
    const notFavorite = await search(ownerClient, { q: '露营', favorite: 0 });
    expect(notFavorite.body.items.map((item) => item.itemId)).toEqual([campingSpareId]);
  });
});

describe('真实链路：建议词契约', () => {
  it('建议词返回 {text,type} 对象（SuggestResponse）', async () => {
    const response = await ownerClient.get<{ suggestions: Array<Record<string, unknown>> }>(
      '/search/suggest?q=露营',
    );
    expect(response.status).toBe(200);
    expect(response.body.suggestions.length).toBeGreaterThan(0);
    for (const suggestion of response.body.suggestions) {
      expect(typeof suggestion).toBe('object');
      expect(typeof suggestion.text).toBe('string');
      expect(['history', 'alias', 'item', 'category']).toContain(suggestion.type);
    }
  });
});

describe('真实链路：写后可见性（job 入队 → 索引执行）', () => {
  it('创建→改名→软删→恢复：索引随 reindex 更新，job payload 带 itemVersion', async () => {
    const created = await createItem(ownerClient, { name: '可见性测试灯' });
    const itemId = String(created.id);

    // 写路径只入队，不阻塞业务；索引未执行前查不到。
    const jobs = await searchJobs(itemId);
    expect(jobs.length).toBeGreaterThanOrEqual(1);
    expect(jobs[0]!.payload.itemId).toBe(itemId);
    expect(jobs[0]!.payload.itemVersion).toBeGreaterThanOrEqual(1);
    const before = await search(ownerClient, { q: '可见性测试灯' });
    expect(before.body.items.map((item) => item.itemId)).not.toContain(itemId);

    expect(await reindexItemForSearch(context, itemId)).toBe('upserted');
    const visible = await search(ownerClient, { q: '可见性测试灯' });
    expect(visible.body.items.map((item) => item.itemId)).toContain(itemId);

    // 改名后重建索引：新名称可见。
    const rename = await ownerClient.patch(`/items/${itemId}`, {
      body: { name: '可见性测试灯-改名' },
      ifMatch: String(await itemVersion(itemId)),
    });
    expect(rename.status).toBe(200);
    expect(await reindexItemForSearch(context, itemId)).toBe('upserted');
    const renamed = await search(ownerClient, { q: '可见性测试灯-改名' });
    expect(renamed.body.items.map((item) => item.itemId)).toContain(itemId);

    // 软删 → 索引移除；恢复 → 重新可见。
    const removed = await ownerClient.delete(`/items/${itemId}`, {
      ifMatch: String(await itemVersion(itemId)),
    });
    expect(removed.status).toBe(200);
    expect(await reindexItemForSearch(context, itemId)).toBe('removed');
    const deleted = await search(ownerClient, { q: '可见性测试灯-改名' });
    expect(deleted.body.items.map((item) => item.itemId)).not.toContain(itemId);

    const restore = await ownerClient.post(`/items/${itemId}/restore`, { body: {} });
    expect([200, 204]).toContain(restore.status);
    expect(await reindexItemForSearch(context, itemId)).toBe('upserted');
    const restored = await search(ownerClient, { q: '可见性测试灯-改名' });
    expect(restored.body.items.map((item) => item.itemId)).toContain(itemId);
  });
});

describe('真实链路：权限、跨家庭隔离与限流', () => {
  it('未登录 401；viewer 可读；跨家庭搜索无可泄露命中', async () => {
    const anonymous = await fetch(`${context.apiBaseUrl}/search?q=露营`);
    expect(anonymous.status).toBe(401);

    const viewer = await search(viewerClient, { q: '露营' });
    expect(viewer.status).toBe(200);
    expect(viewer.body.items.length).toBeGreaterThan(0);

    const other = await search(otherFamilyClient, { q: '露营' });
    expect(other.status).toBe(200);
    expect(other.body.items).toEqual([]);
    expect(other.body.mode).toBe('empty');

    // 跨家庭 id 过滤不泄露：其他家庭拿本家庭房间 id 查询仍为空。
    const leak = await search(otherFamilyClient, { q: '露营', roomId: bedroom.roomId });
    expect(leak.body.items).toEqual([]);
  });

  it('30/min/用户限流：第 31 次 429 RATE_LIMITED + Retry-After', async () => {
    const fresh = await createMemberSession(context, 'viewer');
    const client = createClientForToken(context, fresh.token);
    let limited: Awaited<ReturnType<typeof client.get>> | null = null;
    let firstLimitedAt = 0;
    for (let index = 1; index <= 32; index += 1) {
      const response = await client.get('/search?q=限流测试');
      if (response.status === 429) {
        limited = response;
        firstLimitedAt = index;
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(limited).not.toBeNull();
    expect(firstLimitedAt).toBe(31);
    expect(limited!.problem?.code).toBe('RATE_LIMITED');
    expect(limited!.headers.get('retry-after')).toBeTruthy();
  });
});

describe('真实链路：AI 不可用时显式错误，不降级关键词', () => {
  it('AI 关闭（测试配置）时 /ai/search 返回 503 AI_UNAVAILABLE，/search 关键词路径不受影响', async () => {
    const [ai, keyword] = await Promise.all([
      ownerClient.post<{ code: string; detail: string; requestId: string }>('/ai/search', {
        body: { q: '露营', limit: 10 },
      }),
      search(ownerClient, { q: '露营', limit: 10 }),
    ]);
    expect(ai.status).toBe(503);
    expect(ai.problem?.code).toBe('AI_UNAVAILABLE');
    expect(ai.problem?.requestId).toBeTruthy();
    expect(ai.body).not.toHaveProperty('results');
    expect(ai.body).not.toHaveProperty('mode');
    // 普通关键词检索是独立能力，不依赖 AI，也不受 AI 关闭影响。
    expect(keyword.status).toBe(200);
    expect(keyword.body.items.length).toBeGreaterThan(0);

    const recognize = await ownerClient.post<{ code: string }>('/ai/recognize', { body: { fileId: crypto.randomUUID() } });
    expect(recognize.status).toBe(503);
    expect(recognize.problem?.code).toBe('AI_UNAVAILABLE');
  });

  it('SearchQuery 契约校验：缺 q / limit 越界 / 未知参数 422；suggest q 可选', async () => {
    expect((await ownerClient.get('/search')).status).toBe(422);
    expect((await ownerClient.get('/search?q=露营&limit=51')).status).toBe(422);
    expect((await ownerClient.get('/search?q=露营&unknown=1')).status).toBe(422);
    expect((await ownerClient.get('/search?q=露营&limit=0')).status).toBe(422);
    // 共享 SuggestQuery 的 q 可选（空时返回最近搜索/空建议），路由应 200。
    const suggestWithoutQuery = await ownerClient.get<{ suggestions: unknown[] }>('/search/suggest');
    expect(suggestWithoutQuery.status).toBe(200);
    expect(Array.isArray(suggestWithoutQuery.body.suggestions)).toBe(true);
  });
});
