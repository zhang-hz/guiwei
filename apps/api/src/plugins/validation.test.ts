/**
 * 入参校验归一测试：EmptyRequest 端点接受「无 body」与「{}」两种形式。
 *
 * 源回归：前端“全部已读”以 undefined body 调用，路由声明 EmptyRequest 后 422。
 * 本测试不启动 HTTP/数据库，只验证传输层归一 + 严格空对象语义。
 */
import { EmptyRequest } from '@guiwei/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { parseInput, resolveDeclaredBody } from './validation.js';
import { HttpError } from './errors.js';

describe('resolveDeclaredBody', () => {
  it('EmptyRequest 路由：缺省 body 归一为 {}，显式 {} 保持 {}', () => {
    expect(resolveDeclaredBody(EmptyRequest, undefined)).toEqual({});
    expect(resolveDeclaredBody(EmptyRequest, {})).toEqual({});
    // 缺省 body 归一后可通过严格空对象校验。
    expect(parseInput(EmptyRequest, resolveDeclaredBody(EmptyRequest, undefined), 'body')).toEqual({});
  });

  it('EmptyRequest 路由仍拒绝未知字段', () => {
    const body = resolveDeclaredBody(EmptyRequest, { extra: 1 });
    expect(() => parseInput(EmptyRequest, body, 'body')).toThrow(HttpError);
  });

  it('普通 JSON 端点缺省 body 不被归一（仍需 422，避免静默跳过校验）', () => {
    const schema = z.strictObject({ name: z.string() });
    expect(resolveDeclaredBody(schema, undefined)).toBeUndefined();
    expect(() => parseInput(schema, resolveDeclaredBody(schema, undefined), 'body')).toThrow(HttpError);
  });

  it('未声明 body 的路由返回 undefined（不参与校验）', () => {
    expect(resolveDeclaredBody(undefined, { anything: true })).toBeUndefined();
  });
});
