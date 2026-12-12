/**
 * 媒体上传/下载真实链路行为用例（P3f/P9 expand task-88）。
 *
 * 与 items 套件的差异：本套聚焦上传会话生命周期与媒体自身授权（upload abort/会话数上限/独立下载），
 * 不重复物品照片绑定与 HEIC/配额（已由 items 真实链路覆盖）。
 *
 * 运行：
 *   pnpm --filter @guiwei/backend build
 *   pnpm -w exec vitest run --config tests/security/media/vitest.media.config.ts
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
let editorClient: ApiClient;
let viewerClient: ApiClient;
let otherFamilyClient: ApiClient;
let editorToken: string;

const PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
);

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

/** 原始字节请求（媒体 PUT/GET 非 JSON）。 */
async function rawRequest(
  token: string,
  method: string,
  path: string,
  options: { body?: Uint8Array; headers?: Record<string, string> } = {},
): Promise<Response> {
  const origin = context.apiBaseUrl.replace(/\/api\/v1$/u, '');
  const url = path.startsWith('http')
    ? path
    : path.startsWith('/api/')
      ? `${origin}${path}`
      : `${context.apiBaseUrl}${path}`;
  return fetch(url, {
    method,
    headers: { cookie: `__Host-guiwei_sid=${token}`, ...options.headers },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

/** begin → PUT → complete，返回 fileId/uploadId。 */
async function upload(
  client: ApiClient,
  token: string,
  bytes: Uint8Array = PNG_BYTES,
): Promise<{ fileId: string; uploadId: string }> {
  const begin = await client.post<Record<string, unknown>>('/media/uploads', {
    body: {
      fileName: `media-${Date.now()}.png`,
      mime: 'image/png',
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
      kind: 'item_photo',
    },
    idempotencyKey: `media-begin-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  expect(begin.status).toBe(201);
  const uploadId = String(begin.body.uploadId);
  const put = await rawRequest(token, 'PUT', String(begin.body.contentUrl), {
    body: bytes,
    headers: { 'content-type': 'application/octet-stream' },
  });
  expect(put.status).toBe(200);
  const complete = await client.post<Record<string, unknown>>(`/media/uploads/${uploadId}/complete`, {
    body: { sha256: sha256Hex(bytes) },
    idempotencyKey: `media-complete-${uploadId}`,
  });
  expect(complete.status).toBe(201);
  return { fileId: String(complete.body.fileId), uploadId };
}

beforeAll(async () => {
  context = await createRealApiContext();
  const editor = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  editorToken = editor.token;
  editorClient = createClientForToken(context, editor.token);
  const viewer = await createMemberSession(context, 'viewer');
  viewerClient = createClientForToken(context, viewer.token);

  const otherUserId = crypto.randomUUID();
  const otherFamilyId = crypto.randomUUID();
  await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    otherUserId,
    `other-media-${otherUserId.slice(0, 8)}`,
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
  const other = await createSession(context, {
    userId: otherUserId,
    familyId: otherFamilyId,
    memberId: otherMemberId,
    role: 'owner',
  });
  otherFamilyClient = createClientForToken(context, other.token);
}, 180_000);

afterAll(async () => {
  await context?.close();
});

describe('真实链路：上传会话与媒体授权', () => {
  it('editor 上传→下载 200/ETag/304；viewer 不能上传；匿名 401；跨家庭 404', async () => {
    const { fileId } = await upload(editorClient, editorToken);
    const download = await rawRequest(editorToken, 'GET', `/media/${fileId}/content`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('image/png');
    const etag = download.headers.get('etag');
    expect(etag).toBeTruthy();
    const cached = await rawRequest(editorToken, 'GET', `/media/${fileId}/content`, {
      headers: { 'if-none-match': etag ?? '' },
    });
    expect(cached.status).toBe(304);

    const viewerBegin = await viewerClient.post('/media/uploads', {
      body: { fileName: 'v.png', mime: 'image/png', sizeBytes: PNG_BYTES.length },
      idempotencyKey: `viewer-media-${Date.now()}`,
    });
    expect(viewerBegin.status).toBe(403);
    const anonymous = await fetch(`${context.apiBaseUrl}/media/${fileId}/content`);
    expect(anonymous.status).toBe(401);
    expect((await otherFamilyClient.get(`/media/${fileId}/content`)).status).toBe(404);
  });

  it('abort 取消未完成会话后内容不可用', async () => {
    const begin = await editorClient.post<Record<string, unknown>>('/media/uploads', {
      body: {
        fileName: 'abort.png',
        mime: 'image/png',
        sizeBytes: PNG_BYTES.length,
        sha256: sha256Hex(PNG_BYTES),
        kind: 'item_photo',
      },
      idempotencyKey: `abort-begin-${Date.now()}`,
    });
    expect(begin.status).toBe(201);
    const uploadId = String(begin.body.uploadId);
    await rawRequest(editorToken, 'PUT', String(begin.body.contentUrl), {
      body: PNG_BYTES,
      headers: { 'content-type': 'application/octet-stream' },
    });
    const abort = await editorClient.post(`/media/uploads/${uploadId}/abort`, { body: {} });
    expect([200, 204]).toContain(abort.status);
    const completeAfterAbort = await editorClient.post(`/media/uploads/${uploadId}/complete`, {
      body: { sha256: sha256Hex(PNG_BYTES) },
      idempotencyKey: `abort-complete-${uploadId}`,
    });
    expect([404, 409, 410, 422]).toContain(completeAfterAbort.status);
  });

  it('上传会话数上限：同时 3 个未完成会话后第 4 个 429 QUOTA_EXCEEDED + Retry-After', async () => {
    const created: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const begin = await editorClient.post<Record<string, unknown>>('/media/uploads', {
        body: {
          fileName: `limit-${index}.png`,
          mime: 'image/png',
          sizeBytes: PNG_BYTES.length,
          sha256: sha256Hex(PNG_BYTES),
          kind: 'item_photo',
        },
        idempotencyKey: `limit-begin-${Date.now()}-${index}`,
      });
      if (begin.status === 201) created.push(String(begin.body.uploadId));
    }
    expect(created.length).toBe(3);
    const limited = await editorClient.post('/media/uploads', {
      body: {
        fileName: 'limit-over.png',
        mime: 'image/png',
        sizeBytes: PNG_BYTES.length,
        sha256: sha256Hex(PNG_BYTES),
        kind: 'item_photo',
      },
      idempotencyKey: `limit-over-${Date.now()}`,
    });
    expect(limited.status).toBe(429);
    expect(codeOf(limited)).toBe('QUOTA_EXCEEDED');
    expect(limited.headers.get('retry-after')).toBeTruthy();
  });
});
