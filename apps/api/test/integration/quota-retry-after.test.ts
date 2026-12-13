/**
 * 429 Retry-After 头契约测试（§6.7）：配额/限流错误响应必须带 Retry-After。
 *
 * 通过测试扩展路由抛出领域错误/HttpError，验证全局错误处理器补头；媒体配额 429 走同一处理器。
 */
import { HttpError } from '../../src/plugins/errors.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture.js';

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext({
    extensions: [
      (app) => {
        app.get('/probe/quota-exceeded', async () => {
          throw { statusCode: 429, code: 'QUOTA_EXCEEDED', detail: '媒体配额不足' };
        });
        app.get('/probe/rate-limited', async () => {
          throw new HttpError('RATE_LIMITED', '请求过于频繁', { retryAfter: 42 });
        });
      },
    ],
  });
});

afterAll(async () => {
  await context.close();
});

describe('429 Retry-After', () => {
  it('QUOTA_EXCEEDED 缺省补 60s Retry-After', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/probe/quota-exceeded' });
    expect(response.statusCode).toBe(429);
    expect(response.json()).toMatchObject({ code: 'QUOTA_EXCEEDED' });
    expect(response.headers['retry-after']).toBe('60');
  });

  it('RATE_LIMITED 使用错误携带的 retryAfter', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/probe/rate-limited' });
    expect(response.statusCode).toBe(429);
    expect(response.headers['retry-after']).toBe('42');
  });
});
