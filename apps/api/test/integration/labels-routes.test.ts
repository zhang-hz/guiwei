import type { InjectOptions } from 'fastify';

import { Problem, formatLabelCode } from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import type { OutgoingHttpHeaders } from 'node:http';

import { injectJson, readResponseHeader } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 标签域 18 端点契约 / 权限 / 错误 / 分页 / 限流测试（API 外壳，真实数据库 + 真实渲染器）。
 *
 * 覆盖：7 GET + 11 非 GET 的方法/路径/状态码；member 读 / editor 写 / viewer 403；
 * resolve 四种结果；模板 CRUD/默认/预览；渲染 PNG/PDF/批量（响应头纯读）；记录写矩阵与
 * renderKey stale 409；错误码（Problem+JSON）与 422 聚合；游标分页；手动 resolve 20/分限流；
 * 渲染纯读不写记录。
 *
 * 依据：设计 §7.1–§7.5、§8.5、§8.8、§10.5；AC8/AC9/AC13/AC14/AC16/AC22。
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

/** 断言 Problem+JSON 错误。 */
async function expectProblem(
  context: ApiTestContext,
  request: Parameters<typeof injectJson>[1],
  status: number,
  code: string,
): Promise<Record<string, unknown>> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), request);
  expect(response.statusCode).toBe(status);
  const problem = Problem.parse(response.body);
  expect(problem.code).toBe(code);
  return response.body;
}

/** 通过 API 创建物品并返回 id（写端点要求 Idempotency-Key）。 */
async function createItem(context: ApiTestContext, name: string): Promise<string> {
  const response = await injectJson<{ item: { id: string } }>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/items',
    payload: { name, placement: { inbox: true } },
    headers: { 'idempotency-key': `label-routes-${crypto.randomUUID()}` },
  });
  expect(response.statusCode).toBe(201);
  return response.body.item.id;
}

/**
 * 在 viewer 上下文的家庭内直接种入带码物品（视图角色不能创建物品）。
 *
 * @param context viewer 上下文。
 * @returns 实体 id 与码 id/码串。
 */
async function seedViewerEntity(context: ApiTestContext): Promise<{ itemId: string; codeId: string; code: string }> {
  const familyId = context.family.familyId;
  const itemId = crypto.randomUUID();
  const codeId = crypto.randomUUID();
  const prefix = '5555';
  const serial = 1;
  const code = formatLabelCode(prefix, 1, serial);
  await context.pool.query(
    `INSERT INTO code_namespaces (id, family_id, prefix) VALUES (gen_random_uuid(), $1, $2)
     ON CONFLICT (family_id) DO NOTHING`,
    [familyId, prefix],
  );
  await context.pool.query(
    `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '视图权限物品', 1, '件')`,
    [itemId, familyId],
  );
  await context.pool.query(
    `INSERT INTO codes (id, family_id, namespace, type, serial, code) VALUES ($1, $2, $3, 1, $4, $5)`,
    [codeId, familyId, prefix, serial, code],
  );
  await context.pool.query(
    `INSERT INTO code_bindings (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot)
     VALUES (gen_random_uuid(), $1, $2, 'item', $3, '视图权限物品')`,
    [familyId, codeId, itemId],
  );
  return { itemId, codeId, code };
}

/** 读取实体口径行。 */
async function entityRow(context: ApiTestContext, entityType: string, entityId: string) {
  const response = await injectJson<{
    items: Array<{
      code: { id: string; code: string; state: string } | null;
      printState: string;
      contentUpdated: boolean;
    }>;
  }>(asInjectable(context.app), {
    method: 'GET',
    url: `/api/v1/codes?entityType=${entityType}&entityId=${entityId}`,
  });
  expect(response.statusCode).toBe(200);
  return response.body.items[0]!;
}

/** 读取二进制响应头（单值）。 */
function binaryHeader(headers: OutgoingHttpHeaders, name: string): string {
  const value = headers[name.toLowerCase()];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`响应缺少单值头部 ${name}（实际：${JSON.stringify(value)}）`);
  }
  return value;
}

/** 请求二进制响应（PNG/PDF）。 */
async function injectBinary(
  context: ApiTestContext,
  method: 'GET' | 'POST',
  url: string,
  payload?: InjectOptions['payload'],
) {
  return context.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
  });
}

describe('标签域端点权限矩阵', () => {
  it('member/viewer 可读；viewer 全部写端点 403；editor 可写', async () => {
    const member = await createContext('viewer');
    const seeded = await seedViewerEntity(member);
    const itemId = seeded.itemId;
    const codeId = seeded.codeId;
    const row = { code: { id: codeId, code: seeded.code, state: 'active' }, printState: 'unprinted', contentUpdated: false };

    // 读端点（member 标签；viewer 角色允许）。
    for (const url of [
      '/api/v1/codes?limit=5',
      '/api/v1/codes/summary',
      `/api/v1/codes/${codeId}`,
      '/api/v1/label-templates',
      '/api/v1/label-prints?range=all',
    ]) {
      const response = await injectJson(asInjectable(member.app), { method: 'GET', url });
      expect(response.statusCode).toBe(200);
    }
    const resolveResponse = await injectJson(asInjectable(member.app), {
      method: 'POST',
      url: '/api/v1/codes/resolve',
      payload: { code: row.code!.code },
    });
    expect(resolveResponse.statusCode).toBe(200);

    // 写端点 403（权限标签 editor）。
    for (const request of [
      { method: 'POST' as const, url: '/api/v1/codes', payload: { entityType: 'item', entityId: itemId } },
      { method: 'POST' as const, url: `/api/v1/codes/${codeId}/retire`, payload: { reason: 'manual' } },
      {
        method: 'POST' as const,
        url: `/api/v1/codes/${codeId}/transfer`,
        payload: { entityType: 'item', entityId: itemId },
      },
      { method: 'POST' as const, url: '/api/v1/label-templates', payload: { kind: 'item', spec: undefined } },
      { method: 'PATCH' as const, url: '/api/v1/label-templates/00000000-0000-4000-8000-000000000000', payload: { name: 'x' } },
      { method: 'DELETE' as const, url: '/api/v1/label-templates/00000000-0000-4000-8000-000000000000' },
      { method: 'POST' as const, url: '/api/v1/label-templates/preview', payload: { kind: 'item' } },
      { method: 'GET' as const, url: `/api/v1/label-renders/${codeId}/png` },
      { method: 'GET' as const, url: `/api/v1/label-renders/${codeId}/pdf` },
      { method: 'POST' as const, url: '/api/v1/label-renders/batch-pdf', payload: { codeIds: [codeId], dryRun: true } },
      { method: 'POST' as const, url: '/api/v1/label-prints', payload: { action: 'stuck', items: [{ codeId }] } },
    ]) {
      await expectProblem(member, request, 403, 'FORBIDDEN');
    }

    // editor 角色可写（用独立上下文，避免 viewer 上下文的慢路径）。
    const editor = await createContext('editor');
    const editorItemId = await createItem(editor, '编辑权限物品');
    const editorRow = await entityRow(editor, 'item', editorItemId);
    const png = await injectBinary(editor, 'GET', `/api/v1/label-renders/${editorRow.code!.id}/png?scale=2`);
    expect(png.statusCode).toBe(200);
    const viewerIssue = await injectJson<Record<string, unknown>>(asInjectable(member.app), {
      method: 'POST',
      url: '/api/v1/codes',
      payload: { entityType: 'item', entityId: itemId },
    });
    expect(viewerIssue.statusCode).toBe(403);
  }, 60_000);
});

describe('18 端点端到端契约', () => {
  it('创建即发码 → 列表/汇总/详情 → resolve → 分页', async () => {
    const context = await createContext();
    const itemId = await createItem(context, '契约物品');
    const row = await entityRow(context, 'item', itemId);
    expect(row.code).not.toBeNull();
    expect(row.printState).toBe('unprinted');

    const list = await injectJson<{ items: unknown[]; hasMore: boolean; nextCursor: string | null }>(
      asInjectable(context.app),
      { method: 'GET', url: '/api/v1/codes?limit=1' },
    );
    expect(list.statusCode).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(typeof list.body.hasMore).toBe('boolean');
    expect(list.body.nextCursor === null || typeof list.body.nextCursor === 'string').toBe(true);

    const summary = await injectJson<{ total: number; entities: Record<string, number>; codes: { active: number } }>(
      asInjectable(context.app),
      { method: 'GET', url: '/api/v1/codes/summary' },
    );
    expect(summary.statusCode).toBe(200);
    expect(summary.body.total).toBeGreaterThanOrEqual(1);
    expect(summary.body.codes.active).toBeGreaterThanOrEqual(1);

    const detail = await injectJson<{ id: string; bindings: unknown[]; recentPrints: unknown[]; template: { id: string } }>(
      asInjectable(context.app),
      { method: 'GET', url: `/api/v1/codes/${row.code!.id}` },
    );
    expect(detail.statusCode).toBe(200);
    expect(detail.body.bindings.length).toBeGreaterThanOrEqual(1);
    expect(detail.body.template.id).toMatch(/^[0-9a-f-]{36}$/u);

    const resolve = await injectJson<{ kind: string }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/codes/resolve',
      payload: { raw: `https://guiwei.test/s/${row.code!.code}` },
    });
    expect(resolve.statusCode).toBe(200);
    expect(resolve.body.kind).toBe('hit');

    const manual = await injectJson<{ kind: string }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/codes/resolve',
      payload: { code: row.code!.code.toLowerCase() },
    });
    expect(manual.statusCode).toBe(200);
    expect(manual.body).toEqual(resolve.body);

    // 游标非法 → 400 INVALID_CURSOR。
    await expectProblem(
      context,
      { method: 'GET', url: '/api/v1/codes?cursor=not-a-real-cursor' },
      400,
      'INVALID_CURSOR',
    );
    // 未知字段 strict → 422。
    await expectProblem(
      context,
      { method: 'GET', url: '/api/v1/codes?unknownField=1' },
      422,
      'VALIDATION_FAILED',
    );
  });

  it('POST /codes 补发 / 409 / 404；transfer / retire 生命周期', async () => {
    const context = await createContext();
    const orphanId = crypto.randomUUID();
    await context.pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, 'API补发物品', 1, '件')`,
      [orphanId, context.family.familyId],
    );
    const issued = await injectJson<{ id: string; code: string }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/codes',
      payload: { entityType: 'item', entityId: orphanId },
    });
    expect(issued.statusCode).toBe(201);
    expect(issued.body.code).toMatch(/^GW-/u);
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/codes', payload: { entityType: 'item', entityId: orphanId } },
      409,
      'CODE_ALREADY_BOUND',
    );
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/codes', payload: { entityType: 'item', entityId: crypto.randomUUID() } },
      404,
      'NOT_FOUND',
    );

    // 转移：目标已有码。
    const targetId = await createItem(context, 'API转移目标');
    const targetRow = await entityRow(context, 'item', targetId);
    const transfer = await injectJson<{ code: { entityId: string }; replaced: { codeId: string } | null }>(
      asInjectable(context.app),
      {
        method: 'POST',
        url: `/api/v1/codes/${issued.body.id}/transfer`,
        payload: { entityType: 'item', entityId: targetId },
      },
    );
    expect(transfer.statusCode).toBe(200);
    expect(transfer.body.code.entityId).toBe(targetId);
    expect(transfer.body.replaced?.codeId).toBe(targetRow.code!.id);

    // 退役幂等。
    const retire = await injectJson<{ state: string }>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/codes/${issued.body.id}/retire`,
      payload: { reason: 'label_lost' },
    });
    expect(retire.statusCode).toBe(200);
    expect(retire.body.state).toBe('retired');
    const retireAgain = await injectJson<{ state: string }>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/codes/${issued.body.id}/retire`,
      payload: { reason: 'manual' },
    });
    expect(retireAgain.statusCode).toBe(200);
    expect(retireAgain.body.state).toBe('retired');

    // 退役码转移 → 409；非法原因（entity_purged）→ 422。
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/codes/${issued.body.id}/transfer`,
        payload: { entityType: 'item', entityId: targetId },
      },
      409,
      'CODE_RETIRED',
    );
    await expectProblem(
      context,
      { method: 'POST', url: `/api/v1/codes/${targetRow.code!.id}/retire`, payload: { reason: 'entity_purged' } },
      422,
      'VALIDATION_FAILED',
    );
    // 跨家庭/不存在 code id → 404 CODE_NOT_FOUND。
    await expectProblem(
      context,
      { method: 'GET', url: `/api/v1/codes/${crypto.randomUUID()}` },
      404,
      'CODE_NOT_FOUND',
    );
  });

  it('模板 7 端点 + 预览（0 写）', async () => {
    const context = await createContext();
    const listBefore = await injectJson<{
      items: Array<{
        id: string;
        system: boolean;
        kind: string;
        isDefault: boolean;
        spec: {
          fields: {
            name: { sizePt: number; maxLines: number };
            location: { sizePt: number; maxLines: number };
            meta: { enabled: boolean };
          };
        };
      }>;
    }>(
      asInjectable(context.app),
      { method: 'GET', url: '/api/v1/label-templates' },
    );
    expect(listBefore.statusCode).toBe(200);
    expect(listBefore.body.items.filter((item) => item.system)).toHaveLength(4);
    expect(
      listBefore.body.items
        .filter((item) => item.system)
        .map((item) => (item as { name?: string }).name)
        .sort(),
    ).toEqual([
      'container-standard-40x30',
      'container-standard-60x40',
      'item-standard-40x30',
      'item-standard-60x40',
    ]);
    for (const template of listBefore.body.items.filter((item) => item.system)) {
      expect(template.spec.fields.name).toMatchObject({ sizePt: 8, maxLines: 4 });
      expect(template.spec.fields.location).toMatchObject({ sizePt: 6.5, maxLines: 2 });
      expect(template.spec.fields.meta.enabled).toBe(template.kind === 'container');
    }
    const systemItem = listBefore.body.items.find(
      (item) => item.system && (item as { name?: string }).name === 'item-standard-40x30',
    )!;

    const created = await injectJson<{ id: string; name: string; familyId: string }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-templates',
      payload: { kind: 'item', copyFromId: systemItem.id },
    });
    expect(created.statusCode).toBe(201);
    expect(created.body.familyId).toBe(context.family.familyId);

    const patched = await injectJson<{ name: string; spec: { layout: string } }>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/label-templates/${created.body.id}`,
      payload: { name: 'API 家庭模板' },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.body.name).toBe('API 家庭模板');

    const defaulted = await injectJson<{ isDefault: boolean }>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/label-templates/${created.body.id}/default`,
    });
    expect(defaulted.statusCode).toBe(200);
    expect(defaulted.body.isDefault).toBe(true);

    // 系统模板只读 403；删除家庭模板 204 后重复 404。
    await expectProblem(
      context,
      { method: 'PATCH', url: `/api/v1/label-templates/${systemItem.id}`, payload: { name: '改名' } },
      403,
      'FORBIDDEN',
    );
    const removed = await context.app.inject({
      method: 'DELETE',
      url: `/api/v1/label-templates/${created.body.id}`,
    });
    expect(removed.statusCode).toBe(204);
    await expectProblem(
      context,
      { method: 'DELETE', url: `/api/v1/label-templates/${created.body.id}` },
      404,
      'NOT_FOUND',
    );

    // 预览：真实渲染器（PNG dataURL），介质不影响 previewKey；0 写。
    const before = await context.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    const preview = await injectJson<{ previewDataUrl: string; previewKey: string; qrBoxDots: number; warnings: unknown[] }>(
      asInjectable(context.app),
      { method: 'POST', url: '/api/v1/label-templates/preview', payload: { kind: 'item' } },
    );
    expect(preview.statusCode).toBe(200);
    expect(preview.body.previewDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    // 预览以 png_2x（406dpi）展示，避免 1× 位图在浏览器中被放大成像素块。
    const previewPng = Buffer.from(preview.body.previewDataUrl.slice(preview.body.previewDataUrl.indexOf(',') + 1), 'base64');
    expect(previewPng.readUInt32BE(16)).toBe(640);
    expect(previewPng.readUInt32BE(20)).toBe(480);
    expect(preview.body.qrBoxDots).toBe(123);
    expect(preview.body.previewKey).toHaveLength(64);
    // 保留的 60×40 模板预览仍输出 960×640（2×）与 205dots QR 盒。
    const preview60 = await injectJson<{ previewDataUrl: string; qrBoxDots: number }>(
      asInjectable(context.app),
      {
        method: 'POST',
        url: '/api/v1/label-templates/preview',
        payload: {
          spec: {
            format: 1,
            dpi: 203,
            kind: 'item',
            layout: 'standard',
            size: { widthDots: 480, heightDots: 320 },
            media: {
              presetId: 'media-60x40-gap',
              paper: 'gap',
              material: 'thermal',
              print: { widthMm: 60, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
              offsetDots: { x: 0, y: 0 },
              calibratedAt: null,
              note: '',
            },
            fields: {
              name: { enabled: true, sizePt: 8, maxLines: 4, align: 'left' },
              location: { enabled: true, sizePt: 6.5, maxLines: 2, align: 'left' },
              meta: { enabled: false, sizePt: 5.5 },
              footer: { enabled: false, text: '', sizePt: 5.5 },
              separator: false,
            },
          },
        },
      },
    );
    expect(preview60.statusCode).toBe(200);
    expect(preview60.body.qrBoxDots).toBe(205);
    const previewPng60 = Buffer.from(
      preview60.body.previewDataUrl.slice(preview60.body.previewDataUrl.indexOf(',') + 1),
      'base64',
    );
    expect(previewPng60.readUInt32BE(16)).toBe(960);
    expect(previewPng60.readUInt32BE(20)).toBe(640);
    const after = await context.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);

    // 非法 spec → 422 聚合 errors[]。
    const invalid = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-templates/preview',
      payload: {
        spec: {
          format: 1,
          dpi: 203,
          kind: 'item',
          layout: 'minimal',
          size: { widthDots: 480, heightDots: 320 },
          media: {
            presetId: 'media-60x40-gap',
            paper: 'gap',
            material: 'thermal',
            print: { widthMm: 60, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
            offsetDots: { x: 0, y: 0 },
            calibratedAt: null,
            note: '',
          },
          fields: {
            name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' },
            location: { enabled: true, sizePt: 6, maxLines: 2, align: 'left' },
            meta: { enabled: false, sizePt: 5.5 },
            footer: { enabled: false, text: '', sizePt: 5.5 },
            separator: false,
          },
        },
      },
    });
    expect(invalid.statusCode).toBe(422);
    const problem = Problem.parse(invalid.body as never);
    expect(problem.code).toBe('LABEL_TEMPLATE_INVALID');
    expect(Array.isArray((invalid.body as { errors?: unknown[] }).errors)).toBe(true);

    // 不成对的宽高在共享 schema 层即被拒绝（422 VALIDATION_FAILED），不进入业务校验。
    const legacy = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-templates/preview',
      payload: {
        spec: {
          format: 1,
          dpi: 203,
          kind: 'item',
          layout: 'standard',
          size: { widthDots: 320, heightDots: 320 },
          media: {
            presetId: 'media-40x30-gap',
            paper: 'gap',
            material: 'thermal',
            print: { widthMm: 40, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
            offsetDots: { x: 0, y: 0 },
            calibratedAt: null,
            note: '',
          },
          fields: {
            name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' },
            location: { enabled: true, sizePt: 6, maxLines: 2, align: 'left' },
            meta: { enabled: false, sizePt: 5.5 },
            footer: { enabled: false, text: '', sizePt: 5.5 },
            separator: false,
          },
        },
      },
    });
    expect(legacy.statusCode).toBe(422);
    expect(Problem.parse(legacy.body as never).code).toBe('VALIDATION_FAILED');
  }, 60_000);

  it('渲染 3 端点：PNG/PDF 响应头与纯读；批量 dryRun/生成', async () => {
    const context = await createContext();
    const itemId = await createItem(context, '渲染契约物品');
    const row = await entityRow(context, 'item', itemId);
    const codeId = row.code!.id;
    const printsBefore = await context.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');

    const png1 = await injectBinary(context, 'GET', `/api/v1/label-renders/${codeId}/png?scale=1`);
    expect(png1.statusCode).toBe(200);
    expect(png1.headers['content-type']).toContain('image/png');
    expect(binaryHeader(png1.headers, 'X-Label-Width-Dots')).toBe('320');
    expect(binaryHeader(png1.headers, 'X-Label-Height-Dots')).toBe('240');
    expect(binaryHeader(png1.headers, 'X-Label-Render-Key')).toHaveLength(64);
    expect(binaryHeader(png1.headers, 'cache-control')).toBe('private, no-store');
    expect(binaryHeader(png1.headers, 'content-disposition')).toContain('.png');
    const png2 = await injectBinary(context, 'GET', `/api/v1/label-renders/${codeId}/png?scale=2`);
    expect(png2.statusCode).toBe(200);
    expect(binaryHeader(png2.headers, 'X-Label-Width-Dots')).toBe('320');
    expect(binaryHeader(png2.headers, 'X-Label-Height-Dots')).toBe('240');
    expect(binaryHeader(png2.headers, 'X-Label-Variant')).toBe('png_2x');

    // 显式选择 60×40 系统模板：响应头与输出尺寸保持 480×320。
    const templateList = await injectJson<{ items: Array<{ id: string; name: string }> }>(
      asInjectable(context.app),
      { method: 'GET', url: '/api/v1/label-templates' },
    );
    const system60 = templateList.body.items.find((item) => item.name === 'item-standard-60x40')!;
    const png60 = await injectBinary(
      context,
      'GET',
      `/api/v1/label-renders/${codeId}/png?scale=2&templateId=${system60.id}`,
    );
    expect(png60.statusCode).toBe(200);
    expect(binaryHeader(png60.headers, 'X-Label-Width-Dots')).toBe('480');
    expect(binaryHeader(png60.headers, 'X-Label-Height-Dots')).toBe('320');

    const pdf = await injectBinary(context, 'GET', `/api/v1/label-renders/${codeId}/pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    // 位置打印查询参数透传与校验；非法取值按共享 schema 422。
    const pngFull = await injectBinary(
      context,
      'GET',
      `/api/v1/label-renders/${codeId}/png?scale=2&locationPrint=full`,
    );
    expect(pngFull.statusCode).toBe(200);
    const pdfOff = await injectBinary(
      context,
      'GET',
      `/api/v1/label-renders/${codeId}/pdf?locationPrint=off`,
    );
    expect(pdfOff.statusCode).toBe(200);
    await expectProblem(
      context,
      { method: 'GET', url: `/api/v1/label-renders/${codeId}/png?locationPrint=legacy` },
      422,
      'VALIDATION_FAILED',
    );

    const dryRun = await injectJson<{ counts: Record<string, number> }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-renders/batch-pdf',
      payload: { codeIds: [codeId], dryRun: true },
    });
    expect(dryRun.statusCode).toBe(200);
    expect(dryRun.body.counts).toEqual({ printable: 1, needsAdjust: 0, skipped: 0 });
    const batch = await injectBinary(context, 'POST', '/api/v1/label-renders/batch-pdf', { codeIds: [codeId], dryRun: false });
    expect(batch.statusCode).toBe(200);
    expect(batch.headers['content-type']).toContain('application/pdf');

    // 待归位实体：显式完整位置留下“位置为空”警告；不打印位置抑制该警告。
    const dryRunFull = await injectJson<{
      items: Array<{ warnings: Array<{ code: string; field?: string }> }>;
    }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-renders/batch-pdf',
      payload: { codeIds: [codeId], dryRun: true, locationPrint: 'full' },
    });
    expect(dryRunFull.statusCode).toBe(200);
    expect(
      dryRunFull.body.items[0]?.warnings.some(
        (warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location',
      ),
    ).toBe(true);
    const dryRunOff = await injectJson<{
      items: Array<{ warnings: Array<{ code: string; field?: string }> }>;
    }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-renders/batch-pdf',
      payload: { codeIds: [codeId], dryRun: true, locationPrint: 'off' },
    });
    expect(dryRunOff.statusCode).toBe(200);
    expect(
      dryRunOff.body.items[0]?.warnings.some(
        (warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location',
      ),
    ).toBe(false);

    // 未知码整请求 404 CODE_NOT_FOUND。
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/label-renders/batch-pdf',
        payload: { codeIds: [crypto.randomUUID()], dryRun: true },
      },
      404,
      'CODE_NOT_FOUND',
    );
    const printsAfter = await context.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(printsAfter.rows[0]?.count).toBe(printsBefore.rows[0]?.count);
    void row;
  }, 60_000);

  it('打印记录 2 端点：导出/stuck/批量/stale 409/矩阵 422', async () => {
    const context = await createContext();
    const itemId = await createItem(context, '记录契约物品');
    const row = await entityRow(context, 'item', itemId);
    const codeId = row.code!.id;
    const renderKey = binaryHeader(
      (await injectBinary(context, 'GET', `/api/v1/label-renders/${codeId}/png?scale=2`)).headers,
      'X-Label-Render-Key',
    );
    const exported = await injectJson<{ items: Array<{ action: string; canReprint: boolean }> }>(
      asInjectable(context.app),
      {
        method: 'POST',
        url: '/api/v1/label-prints',
        payload: { action: 'exported', variant: 'png_2x', items: [{ codeId, renderKey }] },
      },
    );
    expect(exported.statusCode).toBe(201);
    expect(exported.body.items[0]).toMatchObject({ action: 'exported', canReprint: true });

    const list = await injectJson<{ items: unknown[]; total: number; hasMore: boolean }>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/label-prints?range=all&limit=5',
    });
    expect(list.statusCode).toBe(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);

    const stuck = await injectJson<{ items: unknown[] }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-prints',
      payload: { action: 'stuck', items: [{ codeId }] },
    });
    expect(stuck.statusCode).toBe(201);
    const stuckAgain = await injectJson<{ items: unknown[] }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/label-prints',
      payload: { action: 'stuck', items: [{ codeId }] },
    });
    expect(stuckAgain.statusCode).toBe(200);

    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/label-prints',
        payload: { action: 'exported', variant: 'png_2x', items: [{ codeId, renderKey: 'f'.repeat(64) }] },
      },
      409,
      'LABEL_RENDER_KEY_STALE',
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/label-prints',
        payload: { action: 'shared', variant: 'png_1x', items: [{ codeId, renderKey }] },
      },
      422,
      'VALIDATION_FAILED',
    );
    // 无导出记录就确认贴好（另一个新码）。
    const otherId = await createItem(context, '记录契约未导出');
    const otherRow = await entityRow(context, 'item', otherId);
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/label-prints',
        payload: { action: 'stuck', items: [{ codeId: otherRow.code!.id }] },
      },
      422,
      'LABEL_EXPORT_REQUIRED',
    );
    // 非法游标。
    await expectProblem(context, { method: 'GET', url: '/api/v1/label-prints?cursor=bad' }, 400, 'INVALID_CURSOR');
  }, 60_000);

  it('手输 resolve 20/分限流（独立于扫码 120/分）', async () => {
    const context = await createContext();
    const unknownCode = 'GW-9999-1000001-0';
    let lastStatus = 200;
    for (let index = 0; index < 21; index += 1) {
      const response = await injectJson(asInjectable(context.app), {
        method: 'POST',
        url: '/api/v1/codes/resolve',
        payload: { code: unknownCode },
      });
      lastStatus = response.statusCode;
    }
    expect(lastStatus).toBe(429);
    // 返回 Retry-After。
    const limited = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/codes/resolve',
      payload: { code: unknownCode },
    });
    const problem = Problem.parse(limited.body);
    expect(problem.code).toBe('RATE_LIMITED');
    expect(readResponseHeader({ headers: limited.headers }, 'retry-after')).toBeTruthy();
    // 扫码分支独立配额（120/分），不受手输 429 影响。
    const scan = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/codes/resolve',
      payload: { raw: 'not-a-url' },
    });
    expect(scan.statusCode).toBe(422);
  }, 60_000);
});
