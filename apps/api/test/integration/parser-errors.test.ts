import { Problem } from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 请求体解析错误的 Problem 映射（L3 回归）。
 *
 * 缺陷背景：Fastify `FST_ERR_CTP_INVALID_JSON_BODY`（自身 statusCode=400）未被错误处理器映射，
 * 曾落到 500 INTERNAL 误导客户端。约束：**parser 层客户端错误统一映射为 4xx Problem
 * （本项目用 VALIDATION_FAILED=422），绝不落 500**；正确 JSON/空/超大 body 行为不回归。
 */

let context: ApiTestContext | undefined;

afterEach(async () => {
  await context?.close();
  context = undefined;
});

/** 创建测试上下文。 */
async function createContext(): Promise<ApiTestContext> {
  context = await createApiTestContext();
  return context;
}

/** 断言 Problem+JSON 的稳定形态。 */
function expectProblem(
  response: { statusCode: number; headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> },
  status: number,
  code: string,
): Record<string, unknown> {
  expect(response.statusCode).toBe(status);
  expect(String(response.headers['content-type'])).toContain('application/problem+json');
  const problem = Problem.parse(response.body);
  expect(problem.code).toBe(code);
  expect(problem.status).toBe(status);
  expect(problem.requestId).toBeTruthy();
  return response.body;
}

describe('请求体解析错误映射（parser 层 4xx 不落 500）', () => {
  it('非法 JSON body → 422 VALIDATION_FAILED（带 requestId，不再 500）', async () => {
    const app = await createContext();
    const response = await injectJson<Record<string, unknown>>(asInjectable(app.app), {
      method: 'POST',
      url: '/api/v1/auth/login/password',
      payload: '{"loginId":',
      headers: { 'content-type': 'application/json' },
    });
    const body = expectProblem(response, 422, 'VALIDATION_FAILED');
    expect(String(body['detail'])).toContain('JSON');
  });

  it('合法 JSON 解析不回归：错误凭证 401、公开端点 200', async () => {
    const app = await createContext();
    const login = await injectJson<Record<string, unknown>>(asInjectable(app.app), {
      method: 'POST',
      url: '/api/v1/auth/login/password',
      payload: { loginId: 'no-such-user@fixture.test', password: 'wrong-password' },
    });
    expectProblem(login, 401, 'INVALID_CREDENTIALS');

    const publicEndpoint = await injectJson<Record<string, unknown>>(asInjectable(app.app), {
      method: 'POST',
      url: '/api/v1/auth/passkey/begin',
      payload: {},
    });
    expect(publicEndpoint.statusCode).toBe(200);
  });

  it('空 body → 422 VALIDATION_FAILED（既有映射不回归）', async () => {
    const app = await createContext();
    const response = await injectJson<Record<string, unknown>>(asInjectable(app.app), {
      method: 'POST',
      url: '/api/v1/auth/login/password',
      payload: '',
      headers: { 'content-type': 'application/json' },
    });
    expectProblem(response, 422, 'VALIDATION_FAILED');
  });

  it('超大 body → 413 PAYLOAD_TOO_LARGE（既有映射不回归）', async () => {
    const app = await createContext();
    const response = await injectJson<Record<string, unknown>>(asInjectable(app.app), {
      method: 'POST',
      url: '/api/v1/auth/login/password',
      payload: 'x'.repeat(1024 * 1024 + 64),
      headers: { 'content-type': 'application/json' },
    });
    expectProblem(response, 413, 'PAYLOAD_TOO_LARGE');
  });
});
