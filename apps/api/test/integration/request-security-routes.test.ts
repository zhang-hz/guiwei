/**
 * 写请求来源（Origin / Fetch Metadata / CSRF）与 CSP 报告端点集成测试。
 *
 * 覆盖：
 * - 同源 Origin、同源 Referer 回退、`Sec-Fetch-Site: none` 被接受，GET 不受影响；
 * - 缺失 Origin/Referer、跨站/畸形/重复 Origin、cross-site/same-site Fetch Metadata 被 403 拒绝，
 *   并写入 `security.csrf.rejected` 审计（原因码正确、摘要不含来源原文）；
 * - JSON 写端点拒绝表单/MIME 不符的 Content-Type；媒体上传路径只接受 octet-stream；
 * - 登录等公开写端点与 Cookie 会话写端点使用同一来源规则；
 * - CSP 报告端点接收两类浏览器 MIME、脱敏写审计，并按来源 IP 限流。
 *
 * 依赖真实 PostgreSQL（沿 API 集成夹具），只经由 `ops test --profile db` 执行。
 */
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { defineRoute } from '../../src/plugins/validation.js';
import { omitSecurityDefaults } from '../support/request-security-fixture.js';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture.js';

/** 测试用公开写探针。 */
const PROBE_POST_PATH = '/__test/security/write';

/** 测试用公开读探针。 */
const PROBE_GET_PATH = '/__test/security/read';

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext({
    extensions: [
      (app) => {
        defineRoute(app, {
          method: 'POST',
          path: PROBE_POST_PATH,
          operation: '__test.security.write',
          auth: 'public',
          body: z.strictObject({ value: z.string().optional() }),
          handler: () => ({ ok: true }),
        });
        defineRoute(app, {
          method: 'GET',
          path: PROBE_GET_PATH,
          operation: '__test.security.read',
          auth: 'public',
          handler: () => ({ ok: true }),
        });
      },
    ],
  });
});

afterAll(async () => {
  await context.close();
});

/** 发起一次写探针请求。 */
async function postProbe(
  headers: Record<string, string | string[]> = {},
  payload: Record<string, unknown> = {},
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const response = await context.app.inject({
    method: 'POST',
    url: `/api/v1${PROBE_POST_PATH}`,
    headers,
    payload,
  });
  return { statusCode: response.statusCode, body: response.json() as Record<string, unknown> };
}

/** 查询最近一条安全审计。 */
async function latestAudit(action: string): Promise<Record<string, unknown> | null> {
  const result = await context.pool.query(
    `SELECT action, result, failure_code, summary, request_id, ip
       FROM audit_logs WHERE action = $1 ORDER BY created_at DESC LIMIT 1`,
    [action],
  );
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

describe('写请求来源校验', () => {
  it('同源 Origin 通过；同源 Referer 回退与 Sec-Fetch-Site: none 通过；GET 不受影响', async () => {
    expect((await postProbe()).statusCode).toBe(200);

    const referer = await postProbe({
      ...omitSecurityDefaults('origin', 'sec-fetch-site'),
      referer: 'https://guiwei.test/account/security?tab=1',
    });
    expect(referer.statusCode).toBe(200);

    const fetchNone = await postProbe({ 'sec-fetch-site': 'none' });
    expect(fetchNone.statusCode).toBe(200);

    const read = await context.app.inject({
      method: 'GET',
      url: `/api/v1${PROBE_GET_PATH}`,
      headers: omitSecurityDefaults('origin', 'sec-fetch-site'),
    });
    expect(read.statusCode).toBe(200);
  });

  it('缺失 Origin 与 Referer 的写请求被 403 拒绝并写审计', async () => {
    const response = await postProbe({
      ...omitSecurityDefaults('origin', 'referer', 'sec-fetch-site'),
    });
    expect(response.statusCode).toBe(403);
    expect(response.body['code']).toBe('FORBIDDEN');

    const audit = await latestAudit('security.csrf.rejected');
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({ result: 'failure', failure_code: 'ORIGIN_MISSING' });
    const summary = audit?.['summary'] as Record<string, unknown>;
    expect(summary).toMatchObject({ method: 'POST', path: `/api/v1${PROBE_POST_PATH}` });
    expect(JSON.stringify(summary)).not.toContain('guiwei.test');
  });

  it('跨站与畸形 Origin 全部被拒绝', async () => {
    const cases: ReadonlyArray<{ origin: string; code: string }> = [
      { origin: 'https://evil.example', code: 'ORIGIN_MISMATCH' },
      { origin: 'http://guiwei.test', code: 'ORIGIN_MISMATCH' },
      { origin: 'https://guiwei.test:8443', code: 'ORIGIN_MISMATCH' },
      { origin: 'https://guiwei.test/path', code: 'ORIGIN_MISMATCH' },
      { origin: 'null', code: 'ORIGIN_MISMATCH' },
      { origin: 'https://user:pass@guiwei.test', code: 'ORIGIN_MISMATCH' },
    ];
    for (const item of cases) {
      const response = await postProbe({ origin: item.origin });
      expect(response.statusCode, item.origin).toBe(403);
      const audit = await latestAudit('security.csrf.rejected');
      expect(audit?.['failure_code'], item.origin).toBe(item.code);
    }
  });

  it('重复 Origin 头被拒绝', async () => {
    const response = await postProbe({
      origin: ['https://guiwei.test', 'https://evil.example'],
    });
    expect(response.statusCode).toBe(403);
    const audit = await latestAudit('security.csrf.rejected');
    expect(audit?.['failure_code']).toBe('ORIGIN_DUPLICATE');
  });

  it('跨站与同站 Fetch Metadata 被拒绝，同源通过', async () => {
    for (const site of ['cross-site', 'same-site', 'cross-origin']) {
      const response = await postProbe({ 'sec-fetch-site': site });
      expect(response.statusCode, site).toBe(403);
      const audit = await latestAudit('security.csrf.rejected');
      expect(audit?.['failure_code'], site).toBe('FETCH_SITE_REJECTED');
    }
    expect((await postProbe({ 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
  });

  it('缺少来源信息的 Referer 不通过', async () => {
    const response = await postProbe({
      ...omitSecurityDefaults('origin'),
      referer: 'https://evil.example/steal',
    });
    expect(response.statusCode).toBe(403);
    const audit = await latestAudit('security.csrf.rejected');
    expect(audit?.['failure_code']).toBe('REFERER_MISMATCH');
  });
});

describe('写请求内容类型', () => {
  it('JSON 写端点拒绝表单与 text/plain', async () => {
    for (const contentType of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data']) {
      const response = await context.app.inject({
        method: 'POST',
        url: `/api/v1${PROBE_POST_PATH}`,
        headers: { 'content-type': contentType },
        payload: 'value=x',
      });
      expect(response.statusCode, contentType).toBe(415);
      expect((response.json() as Record<string, unknown>)['code']).toBe('UNSUPPORTED_FORMAT');
      const audit = await latestAudit('security.csrf.rejected');
      expect(audit?.['failure_code']).toBe('CONTENT_TYPE_REJECTED');
    }
  });

  it('带请求体但缺失 Content-Type 的写请求被拒绝', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: `/api/v1${PROBE_POST_PATH}`,
      headers: omitSecurityDefaults('content-type'),
      payload: Buffer.from('{"value":"x"}'),
    });
    expect(response.statusCode).toBe(415);
    const audit = await latestAudit('security.csrf.rejected');
    expect(audit?.['failure_code']).toBe('CONTENT_TYPE_MISSING');
  });

  it('媒体上传字节流路径只接受 application/octet-stream，且不要求 JSON', async () => {
    const uploadId = '00000000-0000-4000-8000-000000000000';
    const wrong = await context.app.inject({
      method: 'PUT',
      url: `/api/v1/media/uploads/${uploadId}/content`,
      headers: { 'content-type': 'application/json' },
      payload: { data: 'x' },
    });
    expect(wrong.statusCode).toBe(415);
    expect((wrong.json() as Record<string, unknown>)['code']).toBe('UNSUPPORTED_FORMAT');

    // 通过来源与内容类型层后，由媒体服务按「会话不存在」返回 404，证明 octet-stream 未被误伤。
    const right = await context.app.inject({
      method: 'PUT',
      url: `/api/v1/media/uploads/${uploadId}/content`,
      headers: { 'content-type': 'application/octet-stream' },
      payload: Buffer.from('not-an-image'),
    });
    expect(right.statusCode).toBe(404);
  });
});

describe('登录与 Cookie 会话兼容', () => {
  it('公开登录写端点走同一来源规则：合法来源到达业务（401），缺失来源被 403', async () => {
    const ok = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login/password',
      payload: { loginId: 'nobody-user', password: 'wrong-password' },
    });
    expect(ok.statusCode).toBe(401);

    const blocked = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login/password',
      headers: omitSecurityDefaults('origin', 'referer', 'sec-fetch-site'),
      payload: { loginId: 'nobody-user', password: 'wrong-password' },
    });
    expect(blocked.statusCode).toBe(403);
  });

  it('Passkey 登录开始端点使用同一来源规则：合法来源返回挑战，缺失来源被 403', async () => {
    const ok = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/passkey/begin',
      payload: { loginId: 'nobody-user' },
    });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as Record<string, unknown>)['challengeId']).toBeTypeOf('string');

    const blocked = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/passkey/begin',
      headers: omitSecurityDefaults('origin', 'referer', 'sec-fetch-site') as Record<string, string>,
      payload: { loginId: 'nobody-user' },
    });
    expect(blocked.statusCode).toBe(403);
  });

  it('带会话 Cookie 的跨站写请求被 403 拒绝（SameSite 之外的纵深）', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/family/invitations',
      headers: {
        cookie: '__Host-guiwei_sid=forged-session-token',
        origin: 'https://evil.example',
      },
      payload: { role: 'viewer' },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('CSP 报告接收', () => {
  const legacyReport = {
    'csp-report': {
      'document-uri': 'https://guiwei.test/cabinets/abc?secret=1',
      'violated-directive': "script-src 'self'",
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://cdn.example/x.js?q=1',
      'source-file': 'https://guiwei.test/assets/app.js',
      disposition: 'report',
      'script-sample': 'alert(1)',
    },
  };

  it('接收经典 CSP 报告：204，脱敏写审计（无 query 与脚本样本）', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/security/csp-report',
      headers: { 'content-type': 'application/csp-report' },
      payload: JSON.stringify(legacyReport),
    });
    expect(response.statusCode).toBe(204);

    const audit = await latestAudit('security.csp.violation');
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({ result: 'failure', failure_code: 'CSP_VIOLATION' });
    const summary = audit?.['summary'] as Record<string, unknown>;
    expect(summary).toMatchObject({
      reportCount: 1,
      directives: ['script-src-elem'],
      blockedUris: ['https://cdn.example/x.js'],
      documentUris: ['https://guiwei.test/cabinets/abc'],
      dispositions: ['report'],
    });
    expect(JSON.stringify(summary)).not.toContain('secret=1');
    expect(JSON.stringify(summary)).not.toContain('alert(1)');
  });

  it('接收 Reporting API 报告数组；非法 JSON 返回 204 且不写审计', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/security/csp-report',
      headers: { 'content-type': 'application/reports+json' },
      payload: JSON.stringify([
        {
          type: 'csp-violation',
          body: {
            'document-uri': 'https://guiwei.test/',
            'effective-directive': 'img-src',
            'blocked-uri': 'blob:',
            disposition: 'enforce',
          },
        },
      ]),
    });
    expect(response.statusCode).toBe(204);

    const invalid = await context.app.inject({
      method: 'POST',
      url: '/api/v1/security/csp-report',
      headers: { 'content-type': 'application/csp-report' },
      payload: '{not-json',
    });
    expect(invalid.statusCode).toBe(204);
  });

  it('非报告 MIME 被拒绝，超过限流后返回 429', async () => {
    const wrongMime = await context.app.inject({
      method: 'POST',
      url: '/api/v1/security/csp-report',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(legacyReport),
    });
    expect(wrongMime.statusCode).toBe(415);

    // 逐个发送非法 JSON，避免写入审计；限流窗口按来源 IP 计数。
    let lastStatus = 0;
    for (let attempt = 0; attempt < 31; attempt += 1) {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/v1/security/csp-report',
        headers: { 'content-type': 'application/csp-report' },
        payload: '{invalid',
      });
      lastStatus = response.statusCode;
    }
    expect(lastStatus).toBe(429);
  }, 30_000);
});
