/**
 * ShowAPI 66-22 provider 单元测试（无数据库、无外网）。
 *
 * 覆盖：成功体解析（名称/品牌/厂家/描述/分类/规格/源图）、业务未收录、外部系统码、HTTP 429/4xx/5xx、
 * 网络异常、超时与非法响应；断言错误分类与 retryable，并确认结果不含 appKey。
 */

import { describe, expect, it, vi } from 'vitest';

import {
  createShowApiCatalogProvider,
  SHOWAPI_ATTEMPT_TIMEOUT_MS,
  showApiSourceRef,
  type CatalogProviderError,
  type CatalogProviderOutcome,
  type CatalogProviderProduct,
} from '../../src/modules/catalog/showapi-provider';

const BARCODE = '6907376500056';
const BASE_URL = 'https://route.showapi.com/66-22';
const API_KEY = 'test-app-key';

/** 构造 JSON 响应。 */
function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** 成功业务体。 */
function successBody(): Record<string, unknown> {
  return {
    ret_code: '0',
    remark: '查询成功！',
    code: BARCODE,
    goodsName: '强生婴儿牛奶沐浴露300毫升',
    manuName: '强生(中国)有限公司',
    trademark: '强生婴儿',
    spec: '300毫升',
    goodsType: '服装、箱包、个人护理用品>>个人护理用品>>洗浴、身体护理品>>皮肤护理品',
    gpcType: '身体清洁/洗涤/香皂用品',
    description: '个人护理用品',
    img: 'http://img.example.com/product.jpg',
    note: 'checkResult：1；备注：不要解析本字段',
  };
}

/** 断言命中并返回商品。 */
function expectHit(outcome: CatalogProviderOutcome): CatalogProviderProduct {
  expect(outcome.status).toBe('hit');
  if (outcome.status !== 'hit') throw new Error('期望命中结果');
  return outcome.product;
}

/** 断言错误并返回错误摘要。 */
function expectError(outcome: CatalogProviderOutcome): CatalogProviderError {
  expect(outcome.status).toBe('error');
  if (outcome.status !== 'error') throw new Error('期望错误结果');
  return outcome.error;
}

describe('ShowApiCatalogProvider', () => {
  it('解析成功体：字段归一、分类取末级、源图仅接受 http(s)、不解析 note', async () => {
    const fetchImpl = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        jsonResponse({
          showapi_res_code: 0,
          showapi_res_error: '',
          showapi_res_body: successBody(),
        }),
    );
    const provider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl,
    });

    const product = expectHit(await provider.lookup(BARCODE, new AbortController().signal));

    expect(product).toEqual({
      name: '强生婴儿牛奶沐浴露300毫升',
      brand: '强生婴儿',
      manufacturer: '强生(中国)有限公司',
      description: '个人护理用品',
      category: '皮肤护理品',
      specs: [{ label: '规格', value: '300毫升' }],
      imageUrl: 'http://img.example.com/product.jpg',
    });
    const call = fetchImpl.mock.calls[0];
    expect(call).toBeDefined();
    expect(String(call?.[0])).toContain(`appKey=${API_KEY}`);
    expect(String(call?.[1]?.body)).toBe(`code=${BARCODE}`);
    const headers = call?.[1]?.headers as Record<string, string> | undefined;
    expect(headers?.['content-type']).toBe('application/x-www-form-urlencoded');
    expect(JSON.stringify(product)).not.toContain(API_KEY);
  });

  it('ret_code 非 0 是未收录；缺失 ret_code / 空名称是非法响应', async () => {
    const missProvider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl: async () =>
        jsonResponse({
          showapi_res_code: 0,
          showapi_res_body: { ret_code: '-1', remark: '未查到相关信息！' },
        }),
    });
    expect(await missProvider.lookup(BARCODE, new AbortController().signal)).toEqual({ status: 'miss' });

    const missingCodeProvider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl: async () =>
        jsonResponse({ showapi_res_code: 0, showapi_res_body: { goodsName: '商品' } }),
    });
    const missingCode = expectError(
      await missingCodeProvider.lookup(BARCODE, new AbortController().signal),
    );
    expect(missingCode).toMatchObject({ kind: 'protocol', retryable: false });

    const emptyNameProvider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl: async () =>
        jsonResponse({
          showapi_res_code: 0,
          showapi_res_body: { ret_code: '0', goodsName: '   ' },
        }),
    });
    const emptyName = expectError(
      await emptyNameProvider.lookup(BARCODE, new AbortController().signal),
    );
    expect(emptyName).toMatchObject({ kind: 'protocol', retryable: false });
  });

  it('外部系统码非零：provider 错误且不重试', async () => {
    const provider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl: async () =>
        jsonResponse({
          showapi_res_code: 2001,
          showapi_res_error: '系统繁忙',
          showapi_res_body: {},
        }),
    });
    const error = expectError(await provider.lookup(BARCODE, new AbortController().signal));
    expect(error).toEqual({
      kind: 'provider',
      retryable: false,
      statusCode: 200,
      code: '2001',
    });
    expect(JSON.stringify(error)).not.toContain(API_KEY);
  });

  it('HTTP 分类：429/4xx 不重试，5xx 可重试', async () => {
    const classified = async (status: number): Promise<CatalogProviderError> => {
      const provider = createShowApiCatalogProvider({
        baseUrl: BASE_URL,
        apiKey: API_KEY,
        fetchImpl: async () => new Response('error', { status }),
      });
      return expectError(await provider.lookup(BARCODE, new AbortController().signal));
    };

    expect(await classified(429)).toMatchObject({ kind: 'rate_limited', retryable: false, statusCode: 429 });
    expect(await classified(404)).toMatchObject({ kind: 'client', retryable: false, statusCode: 404 });
    expect(await classified(503)).toMatchObject({ kind: 'server', retryable: true, statusCode: 503 });
  });

  it('网络异常与超时：可重试；非法 JSON：不可重试', async () => {
    const networkProvider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl: async () => {
        throw new TypeError('network down');
      },
    });
    expect(await networkProvider.lookup(BARCODE, new AbortController().signal)).toMatchObject({
      status: 'error',
      error: { kind: 'network', retryable: true },
    });

    const timeoutProvider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      timeoutMs: 5,
      fetchImpl: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        }),
    });
    expect(await timeoutProvider.lookup(BARCODE, new AbortController().signal)).toMatchObject({
      status: 'error',
      error: { kind: 'timeout', retryable: true },
    });

    const invalidJsonProvider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl: async () =>
        new Response('not-json', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    expect(await invalidJsonProvider.lookup(BARCODE, new AbortController().signal)).toMatchObject({
      status: 'error',
      error: { kind: 'protocol', retryable: false },
    });
  });

  it('源图非 http(s) 时归一为 null；来源键固定为 showapi:<barcode>', async () => {
    const provider = createShowApiCatalogProvider({
      baseUrl: BASE_URL,
      apiKey: API_KEY,
      fetchImpl: async () =>
        jsonResponse({
          showapi_res_code: 0,
          showapi_res_body: { ...successBody(), img: 'file:///tmp/product.jpg' },
        }),
    });
    const product = expectHit(await provider.lookup(BARCODE, new AbortController().signal));
    expect(product.imageUrl).toBeNull();
    expect(showApiSourceRef(BARCODE)).toBe(`showapi:${BARCODE}`);
    expect(SHOWAPI_ATTEMPT_TIMEOUT_MS).toBe(2_500);
  });
});
