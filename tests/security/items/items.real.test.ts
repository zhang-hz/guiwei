/**
 * 物品域与媒体上传真实链路行为用例（P3c/P3f）。
 *
 * 链路：真实 PostgreSQL + 真实 HTTP 监听 + 数据库 Cookie 会话；业务行为全部经 HTTP 驱动，
 * 仅身份/家庭夹具与跨家庭数据准备使用测试数据库（与 backend-core 的 L2/L3 测试互补）。
 *
 * 覆盖：物品三态位置与互斥、详情 ETag/304、PATCH If-Match、移动、拆分守恒、收藏、软删→回收站→恢复→
 * 彻底删除；媒体上传三端点→绑定物品→主图/排序/删除→鉴权下载 304/404；跨家庭/非法 fileId 无泄露；
 * HEIC 白名单 422 与字节不符 415；viewer/purge 权限；历史分页；`search.index.item` 入队副作用。
 *
 * 运行：
 *   pnpm -w exec vitest run --config tests/security/items/vitest.items.config.ts
 */

import { createHash } from 'node:crypto';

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
let otherFamilyClient: ApiClient;
let ownerToken: string;

/** 读取 Problem.code。 */
function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

/** 1x1 透明 PNG。 */
const PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
);

/** 第二张 PNG（同签名、尾部多一字节，内容哈希不同，避免同家庭 sha256 秒传去重成同一 fileId）。 */
const SECOND_PNG_BYTES = new Uint8Array([...PNG_BYTES, 0]);

/** 伪 HEIC 头（ftypheic），用于验证「声明白名单 MIME 但字节不符」→415。 */
const FAKE_HEIC_BYTES = Uint8Array.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
]);

/** 计算 sha256 十六进制。 */
function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * 原始字节请求（PUT 上传内容 / 下载二进制用；api-client 面向 JSON）。
 * 默认使用主上下文；配额用例可传入小配额上下文。
 */
async function rawRequest(
  token: string,
  method: string,
  path: string,
  options: { readonly body?: Uint8Array; readonly headers?: Record<string, string> } = {},
  target: RealApiContext = context,
): Promise<Response> {
  const targetOrigin = target.apiBaseUrl.replace(/\/api\/v1$/u, '');
  const url = path.startsWith('http')
    ? path
    : path.startsWith('/api/')
      ? `${targetOrigin}${path}`
      : `${target.apiBaseUrl}${path}`;
  return fetch(url, {
    method,
    headers: {
      cookie: `__Host-guiwei_sid=${token}`,
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

/** 媒体上传三段式：begin → PUT content → complete，返回 fileId。 */
async function uploadImage(
  client: ApiClient,
  token: string,
  bytes: Uint8Array = PNG_BYTES,
  mime = 'image/png',
): Promise<string> {
  const begin = await client.post<Record<string, unknown>>('/media/uploads', {
    body: {
      fileName: `fixture-${Date.now()}.png`,
      mime,
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
      kind: 'item_photo',
    },
    idempotencyKey: `upload-begin-${sha256Hex(bytes).slice(0, 12)}-${Date.now()}`,
  });
  expect(begin.status).toBe(201);
  const uploadId = String(begin.body.uploadId);
  const contentUrl = String(begin.body.contentUrl);

  const put = await rawRequest(token, 'PUT', contentUrl, {
    body: bytes,
    headers: { 'content-type': 'application/octet-stream' },
  });
  expect(put.status).toBe(200);

  const complete = await client.post<Record<string, unknown>>(`/media/uploads/${uploadId}/complete`, {
    body: { sha256: sha256Hex(bytes) },
    idempotencyKey: `upload-complete-${uploadId}`,
  });
  expect(complete.status).toBe(201);
  expect(complete.body.state).toBe('committed');
  return String(complete.body.fileId);
}

/** 创建房间/柜体并返回柜体、首个格位 key。 */
async function createCabinetWithCell(client: ApiClient): Promise<{ cabinetId: string; cellKey: string }> {
  const room = await client.post<{ room: { id: string } }>('/rooms', { body: { name: `物品房-${Date.now()}` } });
  expect(room.status).toBe(201);
  const cabinet = await client.post<{ cabinet: { id: string } }>('/cabinets', {
    body: { roomId: room.body.room.id, name: '物品柜', template: 'bookshelf' },
  });
  expect(cabinet.status).toBe(201);
  const cabinetId = cabinet.body.cabinet.id;
  const scene = await client.get<{ cells: Array<{ key: string }> }>(
    `/cabinets/${cabinetId}/scene?detail=summary`,
  );
  expect(scene.status).toBe(200);
  return { cabinetId, cellKey: scene.body.cells[0]!.key };
}

/** 创建 inbox 物品，返回 item DTO。 */
async function createItem(
  client: ApiClient,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await client.post<{ item: Record<string, unknown> }>('/items', {
    body,
    idempotencyKey: `item-create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  expect(response.status).toBe(201);
  return response.body.item;
}

/** 小配额上下文触发媒体配额超限，返回拒绝阶段的状态/错误码/Retry-After。 */
async function triggerQuotaExceeded(): Promise<{
  status: number;
  code?: string;
  retryAfter: string | null;
}> {
  const quotaContext = await createRealApiContext({ mediaQuotaBytes: 1024 });
  try {
    const owner = await createSession(quotaContext, {
      userId: quotaContext.family.userId,
      familyId: quotaContext.family.familyId,
      memberId: quotaContext.family.memberId,
      role: 'owner',
    });
    const client = createClientForToken(quotaContext, owner.token);
    const padded = new Uint8Array(2048);
    padded.set(PNG_BYTES, 0);
    const sha = sha256Hex(padded);
    const begin = await client.post<Record<string, unknown>>('/media/uploads', {
      body: {
        fileName: 'quota-over.png',
        mime: 'image/png',
        sizeBytes: padded.length,
        sha256: sha,
        kind: 'item_photo',
      },
      idempotencyKey: `quota-begin-${Date.now()}`,
    });
    if (begin.status === 429) {
      return { status: begin.status, code: codeOf(begin), retryAfter: begin.headers.get('retry-after') };
    }
    expect(begin.status).toBe(201);
    const put = await rawRequest(
      owner.token,
      'PUT',
      String(begin.body.contentUrl),
      { body: padded, headers: { 'content-type': 'application/octet-stream' } },
      quotaContext,
    );
    expect(put.status).toBe(200);
    const complete = await client.post(`/media/uploads/${String(begin.body.uploadId)}/complete`, {
      body: { sha256: sha },
      idempotencyKey: `quota-complete-${Date.now()}`,
    });
    return { status: complete.status, code: codeOf(complete), retryAfter: complete.headers.get('retry-after') };
  } finally {
    await quotaContext.close();
  }
}

beforeAll(async () => {
  context = await createRealApiContext();
  const owner = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  ownerToken = owner.token;
  ownerClient = createClientForToken(context, owner.token);
  const viewer = await createMemberSession(context, 'viewer');
  viewerClient = createClientForToken(context, viewer.token);

  // 另一家庭（跨家庭 IDOR/媒体下载 404 准备）。
  const otherUserId = crypto.randomUUID();
  const otherFamilyId = crypto.randomUUID();
  await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    otherUserId,
    `other-${otherUserId.slice(0, 8)}`,
    '其他家庭用户',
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
}, 180_000);

afterAll(async () => {
  await context?.close();
});

describe('真实链路：物品三态位置与位置互斥', () => {
  it('创建 inbox / 格位两态；格位与容器同时给出 422 互斥', async () => {
    const inboxItem = await createItem(ownerClient, { name: '待归位物品', quantity: 1 });
    expect(inboxItem.cellKey ?? null).toBeNull();
    expect(inboxItem.containerId ?? null).toBeNull();

    const { cellKey, cabinetId } = await createCabinetWithCell(ownerClient);
    const cellItem = await createItem(ownerClient, {
      name: '格位物品',
      placement: { cellKey },
    });
    expect(cellItem.cellKey).toBe(cellKey);

    const container = await ownerClient.post<{ container: { id: string } }>(
      `/cells/${encodeURIComponent(cellKey)}/containers`,
      {
        body: { kind: 'box', name: '物品盒', placement: { layer: 0, column: 0, units: 1 } },
        idempotencyKey: `container-for-item-${cabinetId}`,
      },
    );
    expect(container.status).toBe(201);

    // task-65：路由在 union schema 前读原始 body，同时给出两种位置 → 422。
    const both = await ownerClient.post('/items', {
      body: {
        name: '互斥物品',
        placement: { cellKey, containerId: container.body.container.id },
      },
      idempotencyKey: `item-mutex-${Date.now()}`,
    });
    expect(both.status).toBe(422);
    expect(codeOf(both)).toBe('VALIDATION_FAILED');
  });

  it('同时给 cellKey 与 containerId 返回 422 VALIDATION_FAILED', async () => {
    const { cellKey } = await createCabinetWithCell(ownerClient);
    const container = await ownerClient.post<{ container: { id: string } }>(
      `/cells/${encodeURIComponent(cellKey)}/containers`,
      {
        body: { kind: 'box', name: '互斥盒', placement: { layer: 0, column: 0, units: 1 } },
        idempotencyKey: `container-mutex-${Date.now()}`,
      },
    );
    expect(container.status).toBe(201);
    const both = await ownerClient.post('/items', {
      body: {
        name: '互斥物品2',
        placement: { cellKey, containerId: container.body.container.id },
      },
      idempotencyKey: `item-mutex2-${Date.now()}`,
    });
    expect(both.status).toBe(422);
  });

  it('创建容器内物品：containerId 写入、cellKey 由容器派生', async () => {
    const { cellKey } = await createCabinetWithCell(ownerClient);
    const container = await ownerClient.post<{ container: { id: string } }>(
      `/cells/${encodeURIComponent(cellKey)}/containers`,
      {
        body: { kind: 'box', name: '容器缺陷盒', placement: { layer: 0, column: 0, units: 1 } },
        idempotencyKey: `container-defect-${Date.now()}`,
      },
    );
    expect(container.status).toBe(201);
    const containerItem = await createItem(ownerClient, {
      name: '容器物品',
      placement: { containerId: container.body.container.id },
    });
    expect(containerItem.containerId).toBe(container.body.container.id);
  });

  it('移动：格位→inbox；If-Match 缺失/过期/正确', async () => {
    const { cellKey } = await createCabinetWithCell(ownerClient);
    const item = await createItem(ownerClient, { name: '移动物品', placement: { cellKey } });

    // 移动前取最新版本；If-Match 由 parseIfMatch 解析（缺头→422、过期→409）。
    const current = await ownerClient.get<{ item: { version: number } }>(`/items/${String(item.id)}`);
    expect(current.status).toBe(200);
    const toInbox = await ownerClient.post<{ item: Record<string, unknown> }>(`/items/${String(item.id)}/move`, {
      body: { to: { inbox: true } },
      ifMatch: String(current.body.item.version),
      idempotencyKey: `item-move-inbox-${String(item.id)}`,
    });
    expect(toInbox.status).toBe(200);
    expect(toInbox.body.item.cellKey ?? null).toBeNull();
    expect(toInbox.body.item.containerId ?? null).toBeNull();

    const missingMatch = await ownerClient.patch(`/items/${String(item.id)}`, { body: { name: '改名' } });
    expect(missingMatch.status).toBe(428);
    expect(codeOf(missingMatch)).toBe('PRECONDITION_REQUIRED');
    const stale = await ownerClient.patch(`/items/${String(item.id)}`, {
      body: { name: '改名' },
      ifMatch: '999999',
    });
    expect(stale.status).toBe(409);
    expect(codeOf(stale)).toBe('CONFLICT');
    const staleProblem = stale.problem as unknown as Record<string, unknown>;
    expect(staleProblem.currentVersion).toBeDefined();
  });

  it('移动到容器内成功（containerId 写入）', async () => {
    const { cellKey } = await createCabinetWithCell(ownerClient);
    const item = await createItem(ownerClient, { name: '移动缺陷物品', placement: { cellKey } });
    const container = await ownerClient.post<{ container: { id: string } }>(
      `/cells/${encodeURIComponent(cellKey)}/containers`,
      {
        body: { kind: 'box', name: '移动缺陷盒', placement: { layer: 0, column: 0, units: 1 } },
        idempotencyKey: `container-move-defect-${String(item.id)}`,
      },
    );
    expect(container.status).toBe(201);
    const current = await ownerClient.get<{ item: { version: number } }>(`/items/${String(item.id)}`);
    const moved = await ownerClient.post(`/items/${String(item.id)}/move`, {
      body: { to: { containerId: container.body.container.id } },
      ifMatch: String(current.body.item.version),
      idempotencyKey: `item-move-container-${String(item.id)}`,
    });
    expect(moved.status).toBe(200);
  });
});

describe('真实链路：详情 ETag / 收藏 / 历史 / 搜索索引', () => {
  it('详情 ETag 命中 304；收藏 toggle；历史倒序分页；search.index.item 入队', async () => {
    const item = await createItem(ownerClient, { name: '详情物品' });
    const detail = await ownerClient.get<{ item: Record<string, unknown> }>(`/items/${String(item.id)}`);
    expect(detail.status).toBe(200);
    const etag = detail.headers.get('etag');
    expect(etag).toMatch(/^W\/"item-\d+"$/u);
    const cached = await ownerClient.get(`/items/${String(item.id)}`, { ifNoneMatch: etag ?? undefined });
    expect(cached.status).toBe(304);

    const favorite = await ownerClient.patch<{ itemId: string; isFavorite: boolean; version: number }>(
      `/items/${String(item.id)}/favorite`,
      { body: { isFavorite: true } },
    );
    expect(favorite.status).toBe(200);
    expect(favorite.body.isFavorite).toBe(true);

    // 再产生一条 move 事件（历史投影包含 moves），保证历史至少 two events。
    const { cellKey: historyCellKey } = await createCabinetWithCell(ownerClient);
    const moved = await ownerClient.post(`/items/${String(item.id)}/move`, {
      body: { to: { cellKey: historyCellKey } },
      ifMatch: String((detail.body.item as { version: number }).version),
      idempotencyKey: `item-history-move-${String(item.id)}`,
    });
    expect(moved.status).toBe(200);

    const history = await ownerClient.get<{
      items: Array<Record<string, unknown>>;
      hasMore: boolean;
      nextCursor: string | null;
    }>(`/items/${String(item.id)}/history?limit=1`);
    expect(history.status).toBe(200);
    expect(Array.isArray(history.body.items)).toBe(true);
    expect(history.body.items.length).toBeLessThanOrEqual(1);
    const full = await ownerClient.get<{ items: Array<Record<string, unknown>> }>(
      `/items/${String(item.id)}/history?limit=50`,
    );
    expect(full.body.items.length).toBeGreaterThanOrEqual(2);

    const jobs = await context.pool.query<{ payload: { itemId: string; itemVersion: number } }>(
      `SELECT payload FROM jobs WHERE type = 'search.index.item' AND family_id = $1 AND payload->>'itemId' = $2`,
      [context.family.familyId, String(item.id)],
    );
    expect(jobs.rows.length).toBeGreaterThanOrEqual(1);
    // ADR-161：job payload 为 { itemId, itemVersion }，按字段断言（不要求严格相等）。
    expect(jobs.rows[0]!.payload.itemVersion).toBeGreaterThanOrEqual(1);
  });
});

describe('真实链路：拆分守恒与软删回收站', () => {
  it('拆分：source 保留 1 件，newItems 合计 = 原数量 - 1', async () => {
    const item = await createItem(ownerClient, { name: '拆分物品', quantity: 3 });
    const split = await ownerClient.post<{
      sourceItem: { quantity: number };
      newItems: Array<{ quantity: number }>;
    }>(`/items/${String(item.id)}/split`, {
      body: { splitCount: 2 },
      ifMatch: String(item.version),
      idempotencyKey: `item-split-${String(item.id)}`,
    });
    expect(split.status).toBe(200);
    expect(split.body.sourceItem.quantity).toBe(1);
    const total = split.body.newItems.reduce((sum, child) => sum + child.quantity, 0);
    expect(total).toBe(2);
  });

  it('软删→回收站→恢复→彻底删除；viewer 无回收站权限', async () => {
    const item = await createItem(ownerClient, { name: '回收站物品' });
    const deleted = await ownerClient.delete<{ ok: boolean; version: number }>(`/items/${String(item.id)}`, {
      ifMatch: String(item.version),
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.ok).toBe(true);
    expect(deleted.body.version).toBe(Number(item.version) + 1);

    const trashViewer = await viewerClient.get('/items?trash=1');
    expect(trashViewer.status).toBe(403);
    const trash = await ownerClient.get<{ items: Array<{ id: string }> }>('/items?trash=1');
    expect(trash.status).toBe(200);
    expect(trash.body.items.some((entry) => entry.id === item.id)).toBe(true);

    const restored = await ownerClient.post(`/items/${String(item.id)}/restore`, { body: {} });
    expect([200, 204]).toContain(restored.status);
    const active = await ownerClient.get(`/items/${String(item.id)}`);
    expect(active.status).toBe(200);

    const purged = await ownerClient.delete(`/items/${String(item.id)}/purge`);
    expect(purged.status).toBe(204);
    const gone = await ownerClient.get(`/items/${String(item.id)}`);
    expect(gone.status).toBe(404);
  });
});

describe('真实链路：媒体上传与物品照片', () => {
  it('上传三端点→绑定物品→主图/排序/下载 304→删除照片', async () => {
    const item = await createItem(ownerClient, { name: '照片物品' });
    const firstFileId = await uploadImage(ownerClient, ownerToken);
    const secondFileId = await uploadImage(ownerClient, ownerToken, SECOND_PNG_BYTES);

    const bound = await ownerClient.post<{ photos: Array<Record<string, unknown>> }>(
      `/items/${String(item.id)}/photos`,
      { body: { fileIds: [firstFileId, secondFileId] }, idempotencyKey: `item-photos-${String(item.id)}` },
    );
    expect(bound.status).toBe(200);
    expect(bound.body.photos.length).toBe(2);
    const [firstPhoto, secondPhoto] = bound.body.photos as Array<{ id: string; sortOrder: number }>;
    expect(firstPhoto!.sortOrder).toBe(0);

    const primary = await ownerClient.patch<{ photos: Array<{ id: string; isPrimary: boolean }> }>(
      `/items/${String(item.id)}/photos/${secondPhoto!.id}`,
      { body: { isPrimary: true } },
    );
    expect(primary.status).toBe(200);
    expect(primary.body.photos.find((photo) => photo.id === secondPhoto!.id)?.isPrimary).toBe(true);

    const download = await rawRequest(ownerToken, 'GET', `/media/${secondFileId}/content`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('image/png');
    const downloadEtag = download.headers.get('etag');
    expect(downloadEtag).toBeTruthy();
    const cached = await rawRequest(ownerToken, 'GET', `/media/${secondFileId}/content`, {
      headers: { 'if-none-match': downloadEtag ?? '' },
    });
    expect(cached.status).toBe(304);

    const anonymous = await fetch(`${context.apiBaseUrl}/media/${secondFileId}/content`);
    expect(anonymous.status).toBe(401);
    const crossFamily = await otherFamilyClient.get(`/media/${secondFileId}/content`);
    expect(crossFamily.status).toBe(404);

    const removed = await ownerClient.delete<{ photos: Array<Record<string, unknown>> }>(
      `/items/${String(item.id)}/photos/${firstPhoto!.id}`,
    );
    expect(removed.status).toBe(200);
    expect(removed.body.photos.length).toBe(1);
  });

  it('HEIC 声明 422；白名单 MIME 但字节为 HEIC → complete 415', async () => {
    const heicDeclared = await ownerClient.post('/media/uploads', {
      body: {
        fileName: 'photo.heic',
        mime: 'image/heic',
        sizeBytes: 1024,
        kind: 'item_photo',
      },
      idempotencyKey: `heic-declared-${Date.now()}`,
    });
    expect(heicDeclared.status).toBe(422);
    expect(codeOf(heicDeclared)).toBe('VALIDATION_FAILED');

    const begin = await ownerClient.post<Record<string, unknown>>('/media/uploads', {
      body: {
        fileName: 'photo.jpg',
        mime: 'image/jpeg',
        sizeBytes: FAKE_HEIC_BYTES.length,
        sha256: sha256Hex(FAKE_HEIC_BYTES),
        kind: 'item_photo',
      },
      idempotencyKey: `heic-bytes-${Date.now()}`,
    });
    expect(begin.status).toBe(201);
    const uploadId = String(begin.body.uploadId);
    const put = await rawRequest(ownerToken, 'PUT', String(begin.body.contentUrl), {
      body: FAKE_HEIC_BYTES,
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(put.status).toBe(200);
    const complete = await ownerClient.post(`/media/uploads/${uploadId}/complete`, {
      body: { sha256: sha256Hex(FAKE_HEIC_BYTES) },
      idempotencyKey: `heic-complete-${uploadId}`,
    });
    expect(complete.status).toBe(415);
    expect(codeOf(complete)).toBe('UNSUPPORTED_FORMAT');
  });
});

describe('真实链路：权限与跨家庭', () => {
  it('viewer 创建物品 403；跨家庭物品 404；editor 不能 purge（管理权限）', async () => {
    const viewerCreate = await viewerClient.post('/items', {
      body: { name: 'viewer 物品' },
      idempotencyKey: `viewer-item-${Date.now()}`,
    });
    expect(viewerCreate.status).toBe(403);
    expect(codeOf(viewerCreate)).toBe('FORBIDDEN');

    const otherItem = await createItem(otherFamilyClient, { name: '其他家庭物品' });
    const crossGet = await ownerClient.get(`/items/${String(otherItem.id)}`);
    expect(crossGet.status).toBe(404);
    expect(codeOf(crossGet)).toBe('NOT_FOUND');

    const item = await createItem(ownerClient, { name: 'purge 权限物品' });
    await ownerClient.delete(`/items/${String(item.id)}`, { ifMatch: String(item.version) });
    const editor = await createMemberSession(context, 'editor');
    const editorClient = createClientForToken(context, editor.token);
    const editorPurge = await editorClient.delete(`/items/${String(item.id)}/purge`);
    expect(editorPurge.status).toBe(403);
  });
});

describe('真实链路：照片引用生命周期', () => {
  it('软删→彻底删除后，已解引用媒体内容不可访问（404）', async () => {
    const item = await createItem(ownerClient, { name: '照片回收物品' });
    // 使用唯一字节，避免同家庭 sha256 秒传复用别的用例的 fileId。
    const uniqueBytes = new Uint8Array([...SECOND_PNG_BYTES, 1]);
    const fileId = await uploadImage(ownerClient, ownerToken, uniqueBytes);
    const bound = await ownerClient.post(`/items/${String(item.id)}/photos`, {
      body: { fileIds: [fileId] },
      idempotencyKey: `item-photo-purge-${String(item.id)}`,
    });
    expect(bound.status).toBe(200);
    expect((await rawRequest(ownerToken, 'GET', `/media/${fileId}/content`)).status).toBe(200);

    const deleted = await ownerClient.delete(`/items/${String(item.id)}`, {
      ifMatch: String(item.version),
    });
    expect(deleted.status).toBe(200);
    const purged = await ownerClient.delete(`/items/${String(item.id)}/purge`);
    expect([200, 204]).toContain(purged.status);

    // file_refs 已解引用（task-66 媒体生命周期），文件内容应按家庭不可见。
    const after = await rawRequest(ownerToken, 'GET', `/media/${fileId}/content`);
    expect(after.status).toBe(404);
  });
});

describe('真实链路：收藏筛选 favorite=1（P0 回归 ab70b25）', () => {
  it('M1 收藏 2/3 仅返回收藏、isFavorite 为真；M2 成员级隔离；取消收藏后不返回', async () => {
    const m1 = await createMemberSession(context, 'editor');
    const m1Client = createClientForToken(context, m1.token);
    const m2 = await createMemberSession(context, 'viewer');
    const m2Client = createClientForToken(context, m2.token);

    const a = await createItem(m1Client, { name: '收藏回归-A' });
    const b = await createItem(m1Client, { name: '收藏回归-B' });
    const c = await createItem(m1Client, { name: '收藏回归-C' });
    for (const item of [a, b]) {
      const favorite = await m1Client.patch(`/items/${String(item.id)}/favorite`, { body: { isFavorite: true } });
      expect(favorite.status).toBe(200);
    }

    const listM1 = await m1Client.get<{
      items: Array<{ id: string; isFavorite: boolean }>;
      nextCursor: string | null;
      hasMore: boolean;
    }>('/items?favorite=1');
    expect(listM1.status).toBe(200);
    expect(listM1.body.items.length).toBe(2);
    expect(listM1.body.items.map((item) => item.id).sort()).toEqual([String(a.id), String(b.id)].sort());
    expect(listM1.body.items.every((item) => item.isFavorite === true)).toBe(true);
    expect(listM1.body.items.map((item) => item.id)).not.toContain(String(c.id));

    // 成员级收藏（ADR-145）：M2 收藏 C，M1 不可见；M2 自己可见。
    const m2Favorite = await m2Client.patch(`/items/${String(c.id)}/favorite`, { body: { isFavorite: true } });
    expect(m2Favorite.status).toBe(200);
    const listM2 = await m2Client.get<{ items: Array<{ id: string; isFavorite: boolean }> }>('/items?favorite=1');
    expect(listM2.status).toBe(200);
    expect(listM2.body.items.map((item) => item.id)).toEqual([String(c.id)]);
    expect(listM2.body.items[0]!.isFavorite).toBe(true);
    const listM1Again = await m1Client.get<{ items: Array<{ id: string }> }>('/items?favorite=1');
    expect(listM1Again.body.items.map((item) => item.id)).not.toContain(String(c.id));
    expect(listM1Again.body.items.length).toBe(2);

    // 取消收藏后不再返回。
    const unfavorite = await m1Client.patch(`/items/${String(b.id)}/favorite`, { body: { isFavorite: false } });
    expect(unfavorite.status).toBe(200);
    const listAfterUnfavorite = await m1Client.get<{ items: Array<{ id: string }> }>('/items?favorite=1');
    expect(listAfterUnfavorite.status).toBe(200);
    expect(listAfterUnfavorite.body.items.map((item) => item.id)).toEqual([String(a.id)]);
  });

  it('组合筛选 favorite=1&inbox=1&limit=1 与游标分页 200', async () => {
    const m1 = await createMemberSession(context, 'editor');
    const m1Client = createClientForToken(context, m1.token);
    const first = await createItem(m1Client, { name: '收藏分页-1' });
    const second = await createItem(m1Client, { name: '收藏分页-2' });
    for (const item of [first, second]) {
      const favorite = await m1Client.patch(`/items/${String(item.id)}/favorite`, { body: { isFavorite: true } });
      expect(favorite.status).toBe(200);
    }

    const page1 = await m1Client.get<{
      items: Array<{ id: string; isFavorite: boolean }>;
      nextCursor: string | null;
      hasMore: boolean;
    }>('/items?favorite=1&inbox=1&limit=1');
    expect(page1.status).toBe(200);
    expect(page1.body.items.length).toBe(1);
    expect(page1.body.hasMore).toBe(true);
    expect(page1.body.nextCursor).toBeTruthy();
    expect(page1.body.items[0]!.isFavorite).toBe(true);

    const page2 = await m1Client.get<{
      items: Array<{ id: string }>;
      hasMore: boolean;
      nextCursor: string | null;
    }>(`/items?favorite=1&inbox=1&limit=1&cursor=${encodeURIComponent(page1.body.nextCursor!)}`);
    expect(page2.status).toBe(200);
    expect(page2.body.items.length).toBe(1);
    expect(page2.body.items[0]!.id).not.toBe(page1.body.items[0]!.id);
    expect(page2.body.hasMore).toBe(false);
    expect(page2.body.nextCursor).toBeNull();
  });
});

describe('真实链路：POST /items 初始库存与批次（task-148 / REQ-0352）', () => {
  it('inventory + 多条批次随物品创建落库；详情/库存/流水/批次回读一致', async () => {
    const payload = {
      name: `初始库存物品-${Date.now()}`,
      quantity: 10,
      unit: '件',
      placement: { inbox: true },
      inventory: { total: 10, unit: '件' },
      lots: [
        { batchNo: 'REAL-B1', expiresAt: '2027-06-30', quantity: 4, note: '先到' },
        { batchNo: 'REAL-B2', expiresAt: null, quantity: 6, note: null },
      ],
    };
    const idempotencyKey = `item-initial-stock-${Date.now()}`;
    const created = await ownerClient.post<{ item: Record<string, unknown> }>('/items', {
      body: payload,
      idempotencyKey,
    });
    expect(created.status).toBe(201);
    const item = created.body.item;
    expect(item.version).toBe(1);
    expect(item.quantity).toBe(10);
    expect(item.inventory).toMatchObject({ total: 10, remaining: 10, unit: '件', version: 1 });
    expect(item.lots).toHaveLength(2);

    // 详情（事务外）与创建响应一致；expiresAt 为自然日字符串。
    const detail = await ownerClient.get<{ item: Record<string, unknown> }>(`/items/${String(item.id)}`);
    expect(detail.status).toBe(200);
    const lots = detail.body.item.lots as Array<{ batchNo: string | null; expiresAt: string | null; quantity: number }>;
    expect(lots.map((lot) => [lot.batchNo, lot.expiresAt, lot.quantity])).toEqual([
      ['REAL-B1', '2027-06-30', 4],
      ['REAL-B2', null, 6],
    ]);

    const stock = await ownerClient.get<{ inventory: Record<string, unknown> }>(
      `/items/${String(item.id)}/inventory`,
    );
    expect(stock.status).toBe(200);
    expect(stock.body.inventory).toMatchObject({ total: 10, remaining: 10 });

    const logs = await ownerClient.get<{ items: Array<Record<string, unknown>> }>(
      `/items/${String(item.id)}/inventory/logs?limit=10`,
    );
    expect(logs.status).toBe(200);
    expect(logs.body.items).toHaveLength(1);
    expect(logs.body.items[0]).toMatchObject({ action: 'in', amount: 10, note: 'initial' });

    // 幂等重放：同键同体返回首次结果，不重复落库存/批次。
    const replay = await ownerClient.post<{ item: Record<string, unknown> }>('/items', {
      body: payload,
      idempotencyKey,
    });
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotent-replayed')).toBe('true');
    expect(replay.body.item.id).toBe(item.id);
    expect(replay.body.item.lots).toHaveLength(2);
  });

  it('仅批次（无 inventory）创建非库存型物品；详情回填 lots、库存接口 422', async () => {
    const created = await createItem(ownerClient, {
      name: `仅批次物品-${Date.now()}`,
      quantity: 5,
      unit: '件',
      placement: { inbox: true },
      lots: [
        { batchNo: 'REAL-TEA', expiresAt: '2027-04-01', quantity: 2, note: null },
        { batchNo: null, expiresAt: null, quantity: 3, note: null },
      ],
    });
    expect(created.inventory).toBeNull();
    expect(created.lots).toHaveLength(2);

    const detail = await ownerClient.get<{ item: Record<string, unknown> }>(`/items/${String(created.id)}`);
    expect(detail.body.item.lots).toHaveLength(2);

    const stock = await ownerClient.get(`/items/${String(created.id)}/inventory`);
    expect(stock.status).toBe(422);
    expect(codeOf(stock)).toBe('INVENTORY_NOT_ENABLED');
  });

  it('非法合计/日期 422、重复批次 409；不落半成品物品', async () => {
    const mismatch = await ownerClient.post('/items', {
      body: {
        name: `非法合计-${Date.now()}`,
        quantity: 10,
        unit: '件',
        inventory: { total: 8, unit: '件' },
        lots: [{ batchNo: null, expiresAt: null, quantity: 8, note: null }],
      },
      idempotencyKey: `item-stock-bad-total-${Date.now()}`,
    });
    expect(mismatch.status).toBe(422);
    expect(codeOf(mismatch)).toBe('QUANTITY_MANAGED_BY_INVENTORY');

    const badDate = await ownerClient.post('/items', {
      body: {
        name: `非法日期-${Date.now()}`,
        quantity: 2,
        unit: '件',
        inventory: { total: 2, unit: '件' },
        lots: [{ batchNo: 'BAD-DATE', expiresAt: '2027-02-30', quantity: 2, note: null }],
      },
      idempotencyKey: `item-stock-bad-date-${Date.now()}`,
    });
    expect(badDate.status).toBe(422);
    expect(codeOf(badDate)).toBe('LOT_STATE_INVALID');

    const duplicate = await ownerClient.post('/items', {
      body: {
        name: `重复批次-${Date.now()}`,
        quantity: 2,
        unit: '件',
        lots: [
          { batchNo: 'DUP', expiresAt: '2027-01-01', quantity: 1, note: null },
          { batchNo: 'DUP', expiresAt: '2027-01-01', quantity: 1, note: null },
        ],
      },
      idempotencyKey: `item-stock-duplicate-${Date.now()}`,
    });
    expect(duplicate.status).toBe(409);
    expect(codeOf(duplicate)).toBe('CONFLICT');
  });
});

// 配额用例会重建测试库 schema（独立上下文），必须放在最后，避免清掉本文件其它用例的会话行。
describe('真实链路：媒体家庭配额', () => {
  it('超过家庭配额返回 429 QUOTA_EXCEEDED（小配额测试上下文）', async () => {
    const exceeded = await triggerQuotaExceeded();
    expect(exceeded.status).toBe(429);
    expect(exceeded.code).toBe('QUOTA_EXCEEDED');
  });

  it('超过家庭配额 429 带 Retry-After（backend-platform 已修复）', async () => {
    const exceeded = await triggerQuotaExceeded();
    expect(exceeded.status).toBe(429);
    expect(exceeded.retryAfter).toBeTruthy();
  });
});

describe('PR1-03 补充：库存取最后一件（task-162）', () => {
  it('取最后一件 → 200 且 quantity/remaining 归 0；再取 409；详情可读', async () => {
    const item = await createItem(ownerClient, {
      name: `最后一件真实链路-${Date.now()}`,
      quantity: 2,
      unit: '件',
      placement: { inbox: true },
    });
    const itemId = String(item.id);
    const taken = await ownerClient.post<{
      item: { quantity: number; inventory: { remaining: number } };
      inventory: { remaining: number; total: number; version: number };
      log: { action: string; amount: number };
    }>(`/items/${itemId}/inventory/take`, {
      body: { amount: 2 },
      ifMatch: '1',
      idempotencyKey: `last-unit-take-${itemId}`,
    });
    expect(taken.status).toBe(200);
    expect(taken.body.inventory).toMatchObject({ total: 2, remaining: 0, version: 2 });
    expect(taken.body.item.quantity).toBe(0);
    expect(taken.body.item.inventory.remaining).toBe(0);
    expect(taken.body.log).toMatchObject({ action: 'out', amount: -2 });

    const again = await ownerClient.post(`/items/${itemId}/inventory/take`, {
      body: { amount: 1 },
      ifMatch: '2',
      idempotencyKey: `last-unit-take-again-${itemId}`,
    });
    expect(again.status).toBe(409);
    expect(codeOf(again)).toBe('STOCK_INSUFFICIENT');

    const detail = await ownerClient.get<{ item: Record<string, unknown> }>(`/items/${itemId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.item.quantity).toBe(0);
    expect((detail.body.item.inventory as { remaining: number }).remaining).toBe(0);
  });
});