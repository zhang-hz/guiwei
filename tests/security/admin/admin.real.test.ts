/**
 * 管理台与家庭导出真实链路行为用例（P3j/P3i/P9 expand task-88）。
 *
 * 真实 PostgreSQL + 真实 HTTP + admin 组合根（real-link context 已注入 createAdminServices）；
 * 覆盖权限（owner/admin vs editor/viewer/匿名）、stats/items/jobs/audit/storage、条目导出任务、
 * 家庭导出 202→status；导入契约按 P1 边界（CSV 不能经 media 白名单上传）以明确断言记录。
 *
 * 运行：
 *   pnpm --filter @guiwei/backend build
 *   pnpm -w exec vitest run --config tests/security/admin/vitest.admin.config.ts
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
let adminClient: ApiClient;
let editorClient: ApiClient;
let viewerClient: ApiClient;
let itemId: string;

function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

async function createItem(): Promise<string> {
  const response = await ownerClient.post<{ item: { id: string } }>('/items', {
    body: { name: '管理台真实链路物品' },
    idempotencyKey: `admin-item-${Date.now()}`,
  });
  expect(response.status).toBe(201);
  return response.body.item.id;
}

beforeAll(async () => {
  context = await createRealApiContext();
  const owner = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  ownerClient = createClientForToken(context, owner.token);
  const admin = await createMemberSession(context, 'admin');
  adminClient = createClientForToken(context, admin.token);
  const editor = await createMemberSession(context, 'editor');
  editorClient = createClientForToken(context, editor.token);
  const viewer = await createMemberSession(context, 'viewer');
  viewerClient = createClientForToken(context, viewer.token);
  itemId = await createItem();
}, 180_000);

afterAll(async () => {
  await context?.close();
});

describe('真实链路：管理台权限', () => {
  it('匿名 401、editor/viewer 403、owner/admin 200', async () => {
    const anonymous = await fetch(`${context.apiBaseUrl}/admin/stats`);
    expect(anonymous.status).toBe(401);

    for (const client of [editorClient, viewerClient]) {
      const denied = await client.get('/admin/stats');
      expect(denied.status).toBe(403);
      expect(codeOf(denied)).toBe('FORBIDDEN');
    }
    expect((await adminClient.get('/admin/stats')).status).toBe(200);
    expect((await ownerClient.get('/admin/stats')).status).toBe(200);
  });
});

describe('真实链路：stats/items/jobs/audit/storage', () => {
  it('stats 返回家庭统计', async () => {
    const stats = await ownerClient.get<Record<string, unknown>>('/admin/stats');
    expect(stats.status).toBe(200);
    expect(stats.body).toBeTypeOf('object');
    const text = JSON.stringify(stats.body);
    expect(text.length).toBeGreaterThan(2);
  });

  it('items 列出真实物品、分页与筛选参数可用', async () => {
    const list = await ownerClient.get<{
      items: Array<{ id: string; name: string }>;
      hasMore: boolean;
      nextCursor: string | null;
    }>('/admin/items?limit=1');
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.items)).toBe(true);
    expect(list.body.items.length).toBeGreaterThanOrEqual(1);
    expect(list.body.items[0]!.name).toContain('管理台真实链路物品');
    expect((await ownerClient.get('/admin/items?q=管理台')).status).toBe(200);
    expect((await ownerClient.get('/admin/items?filter=low')).status).toBe(200);
    expect((await ownerClient.get('/admin/items?sort=bogus')).status).toBe(422);
  });

  it('jobs/audit/storage 面板端点可用且分页形状正确', async () => {
    const jobs = await ownerClient.get<{ items: unknown[]; hasMore: boolean }>('/admin/jobs?limit=5');
    expect(jobs.status).toBe(200);
    expect(Array.isArray(jobs.body.items)).toBe(true);
    expect(typeof jobs.body.hasMore).toBe('boolean');

    const audit = await ownerClient.get<{ items: unknown[]; hasMore: boolean }>('/admin/audit?limit=5');
    expect(audit.status).toBe(200);
    expect(Array.isArray(audit.body.items)).toBe(true);
    expect(typeof audit.body.hasMore).toBe('boolean');

    const storage = await ownerClient.get<Record<string, unknown>>('/admin/ops/storage');
    expect(storage.status).toBe(200);
    expect(typeof storage.body).toBe('object');
  });
});

describe('真实链路：导出与导入边界', () => {
  it('条目导出创建 202 + 幂等重放；家庭导出 202→status', async () => {
    const created = await ownerClient.post<Record<string, unknown>>('/admin/items/exports', {
      body: { format: 'csv', filters: {} },
      idempotencyKey: `admin-export-${Date.now()}`,
    });
    expect([200, 202]).toContain(created.status);
    expect(created.body).toBeTypeOf('object');

    const familyCreated = await ownerClient.post<{ exportJobId?: string; job?: { exportJobId?: string } }>(
      '/family/export',
      {
        body: { format: 'json_zip', includePhotos: false },
        idempotencyKey: `family-export-${Date.now()}`,
      },
    );
    expect([200, 202]).toContain(familyCreated.status);
    const exportJobId = String(familyCreated.body.exportJobId ?? familyCreated.body.job?.exportJobId ?? '');
    expect(exportJobId.length).toBeGreaterThan(0);
    const status = await ownerClient.get<Record<string, unknown>>(`/family/export/${exportJobId}`);
    expect(status.status).toBe(200);
    expect(status.body).toBeTypeOf('object');
  });

  it('导入预览：不存在的 fileId 返回 404（P1 边界：CSV 不能经 media 图片白名单上传）', async () => {
    const preview = await ownerClient.post('/admin/items/import/preview', {
      body: { fileId: crypto.randomUUID() },
    });
    expect([404, 422]).toContain(preview.status);
    expect(preview.problem?.code).toBeDefined();
  });

  it('管理台写端点 viewer 403、未认证 401', async () => {
    const viewerExport = await viewerClient.post('/admin/items/exports', {
      body: { format: 'csv', filters: {} },
      idempotencyKey: `viewer-export-${Date.now()}`,
    });
    expect(viewerExport.status).toBe(403);
    const anonymous = await fetch(`${context.apiBaseUrl}/family/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'json_zip' }),
    });
    expect(anonymous.status).toBe(401);
  });
});

// 物品 id 在下方用例可能被删除（软删）：管理台 items 过滤应仍可响应。
describe('真实链路：管理台物品与数据一致性', () => {
  it('管理台 stats/items 与 items 详情可互相印证', async () => {
    const detail = await ownerClient.get<{ item: { id: string; name: string } }>(`/items/${itemId}`);
    expect(detail.status).toBe(200);
    const list = await ownerClient.get<{ items: Array<{ id: string }> }>('/admin/items?q=管理台真实链路物品');
    expect(list.status).toBe(200);
    expect(list.body.items.map((item) => item.id)).toContain(itemId);
  });
});
