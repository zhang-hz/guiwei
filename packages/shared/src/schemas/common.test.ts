/**
 * 公共 schema 与协议常量测试。
 *
 * 覆盖：Problem、Capacity、UnitChain、分页、幂等键、ETag 编解码、SSE 事件、编码约定。
 * 权威：data-and-api §6；ADR-147；ADR-131。
 */
import { describe, expect, it } from 'vitest';

import { z } from 'zod';

import {
  API_BASE_PATH,
  API_HEADERS,
  BooleanQuery,
  Capacity,
  CursorQuery,
  DateOnly,
  EmptyRequest,
  EmptyResponse,
  FieldError,
  formatContentEtag,
  formatVersionEtag,
  Id,
  IdempotencyKey,
  Page,
  parseVersionEtag,
  Problem,
  PROBLEM_CONTENT_TYPE,
  SESSION_COOKIE_NAME,
  SORT_WHITELISTS,
  SseEvent,
  SseDoneEvent,
  SseErrorEvent,
  SseProgressEvent,
  Timestamp,
  UnitChain,
  WeakEtag,
} from './common.js';

describe('标识与时间', () => {
  it('Id 只接受 UUID', () => {
    expect(Id.safeParse('0193a1f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b').success).toBe(true);
    expect(Id.safeParse('not-a-uuid').success).toBe(false);
  });

  it('Timestamp 与 DateOnly 格式', () => {
    expect(Timestamp.safeParse('2026-11-08T09:00:00Z').success).toBe(true);
    expect(Timestamp.safeParse('2026-11-08 09:00:00').success).toBe(false);
    expect(DateOnly.safeParse('2027-06-30').success).toBe(true);
    expect(DateOnly.safeParse('2027/06/30').success).toBe(false);
  });

  it('API 基础常量', () => {
    expect(API_BASE_PATH).toBe('/api/v1');
    expect(PROBLEM_CONTENT_TYPE).toBe('application/problem+json');
    expect(SESSION_COOKIE_NAME).toBe('__Host-guiwei_sid');
    const headerValues = Object.values(API_HEADERS);
    expect(new Set(headerValues).size).toBe(headerValues.length);
    for (const value of headerValues) {
      expect(value.length).toBeGreaterThan(0);
    }
  });
});

describe('Problem', () => {
  const validProblem = {
    type: 'https://ab.invalid/problems/conflict',
    title: '版本冲突',
    status: 409,
    code: 'CONFLICT',
    detail: '内容已被家人修改',
    requestId: 'req-123',
    currentVersion: 7,
    current: { name: '客厅' },
  };

  it('合法 Problem 可解析', () => {
    expect(Problem.safeParse(validProblem).success).toBe(true);
  });

  it('未注册错误码与缺失 requestId 被拒绝', () => {
    expect(Problem.safeParse({ ...validProblem, code: 'CAPACITY_EXCEEDED' }).success).toBe(false);
    const { requestId: _requestId, ...withoutRequestId } = validProblem;
    expect(Problem.safeParse(withoutRequestId).success).toBe(false);
  });

  it('字段级错误可携带 errors[]', () => {
    expect(FieldError.safeParse({ path: 'sections.0.rows', message: '比例之和必须为 1' }).success).toBe(
      true,
    );
  });
});

describe('Capacity 与 UnitChain', () => {
  it('Capacity 的 displayOnly 必须为 true', () => {
    const capacity = { usedPoints: 6, capacityPoints: 4, over: 2, displayOnly: true };
    expect(Capacity.safeParse(capacity).success).toBe(true);
    expect(Capacity.safeParse({ ...capacity, displayOnly: false }).success).toBe(false);
  });

  it('UnitChain 因子必须为正整数', () => {
    const chain = {
      outer: '箱',
      inner: '包',
      base: '抽',
      perOuter: 24,
      perInner: 100,
      level: 'outer',
    };
    expect(UnitChain.safeParse(chain).success).toBe(true);
    expect(UnitChain.safeParse({ ...chain, perOuter: 0 }).success).toBe(false);
    expect(UnitChain.safeParse({ ...chain, perInner: 1.5 }).success).toBe(false);
    expect(UnitChain.safeParse({ ...chain, level: 'middle' }).success).toBe(false);
  });
});

describe('分页、幂等与空对象', () => {
  it('CursorQuery 默认 limit=20 并拒绝越界', () => {
    expect(CursorQuery.parse({})).toEqual({ limit: 20 });
    expect(CursorQuery.parse({ limit: '30' })).toEqual({ limit: 30 });
    expect(CursorQuery.safeParse({ limit: 0 }).success).toBe(false);
    expect(CursorQuery.safeParse({ limit: 101 }).success).toBe(false);
    expect(CursorQuery.safeParse({ cursor: 'x'.repeat(513) }).success).toBe(false);
  });

  it('Page 工厂生成分页响应', () => {
    const schema = Page(z.object({ id: z.string() }));
    expect(schema.parse({ items: [{ id: 'a' }], nextCursor: null, hasMore: false })).toEqual({
      items: [{ id: 'a' }],
      nextCursor: null,
      hasMore: false,
    });
    expect(schema.safeParse({ items: [], nextCursor: null, hasMore: false, total: -1 }).success).toBe(
      false,
    );
  });

  it('IdempotencyKey 长度 16–128', () => {
    expect(IdempotencyKey.safeParse('x'.repeat(16)).success).toBe(true);
    expect(IdempotencyKey.safeParse('x'.repeat(128)).success).toBe(true);
    expect(IdempotencyKey.safeParse('x'.repeat(15)).success).toBe(false);
    expect(IdempotencyKey.safeParse('x'.repeat(129)).success).toBe(false);
  });

  it('EmptyRequest 严格拒绝未知字段，EmptyResponse 固定 ok', () => {
    expect(EmptyRequest.safeParse({}).success).toBe(true);
    expect(EmptyRequest.safeParse({ extra: 1 }).success).toBe(false);
    expect(EmptyResponse.parse({ ok: true })).toEqual({ ok: true });
    expect(EmptyResponse.safeParse({ ok: false }).success).toBe(false);
  });

  it('排序白名单与端点文档一致', () => {
    expect(SORT_WHITELISTS.items).toEqual(['updatedAt', 'createdAt', 'name', 'lastUsedAt']);
    expect(SORT_WHITELISTS.containers).toEqual(['sortOrder', 'placementLayer', 'placementColumn']);
    expect(SORT_WHITELISTS.models).toEqual(['updatedAt', 'name']);
  });

  it('BooleanQuery 显式解析 0/1/true/false（ADR-153）', () => {
    expect(BooleanQuery.parse('1')).toBe(true);
    expect(BooleanQuery.parse('0')).toBe(false);
    expect(BooleanQuery.parse('true')).toBe(true);
    expect(BooleanQuery.parse('false')).toBe(false);
    expect(BooleanQuery.parse(true)).toBe(true);
    for (const invalid of ['yes', 'no', '', '2', 'TRUE']) {
      expect(BooleanQuery.safeParse(invalid).success).toBe(false);
    }
  });
});

describe('ETag 编解码', () => {
  it('版本 ETag 生成与解析往返', () => {
    expect(formatVersionEtag(7)).toBe('W/"7"');
    expect(parseVersionEtag('W/"7"')).toBe(7);
    expect(parseVersionEtag(' W/"42" ')).toBe(42);
    expect(WeakEtag.safeParse(formatVersionEtag(7)).success).toBe(true);
  });

  it('非法 ETag 返回 null', () => {
    for (const etag of ['', '7', '"7"', 'W/7', 'W/"abc"', 'W/"7', 'w/"7"']) {
      expect(parseVersionEtag(etag)).toBeNull();
    }
  });

  it('内容 ETag 取 sha256 前 16 位小写', () => {
    const sha = 'ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789';
    expect(formatContentEtag(sha)).toBe('W/"abcdef0123456789"');
    expect(WeakEtag.safeParse(formatContentEtag(sha)).success).toBe(true);
  });
});

describe('SSE 事件', () => {
  it('progress / done / error 事件可解析', () => {
    expect(
      SseProgressEvent.parse({
        jobId: 'job_123',
        status: 'running',
        stage: 'rendering',
        progress: 72,
        message: '渲染 4 视角',
      }),
    ).toMatchObject({ progress: 72 });
    expect(
      SseDoneEvent.parse({
        jobId: 'job_123',
        status: 'done',
        stage: 'done',
        progress: 100,
        result: { modelId: 'mdl_1' },
      }),
    ).toMatchObject({ status: 'done' });
    expect(
      SseErrorEvent.parse({
        jobId: 'job_123',
        status: 'dead',
        stage: 'rendering',
        code: 'MODEL_GENERATION_FAILED',
        message: '生成失败',
      }),
    ).toMatchObject({ code: 'MODEL_GENERATION_FAILED' });
  });

  it('事件信封按 event 判别，错误码必须已注册', () => {
    expect(
      SseEvent.safeParse({
        event: 'progress',
        data: { jobId: 'j', status: 'running', stage: null, progress: 1 },
      }).success,
    ).toBe(true);
    expect(
      SseEvent.safeParse({
        event: 'error',
        data: { jobId: 'j', status: 'dead', stage: null, code: 'NOPE', message: 'x' },
      }).success,
    ).toBe(false);
    expect(
      SseEvent.safeParse({
        event: 'unknown',
        data: { jobId: 'j' },
      }).success,
    ).toBe(false);
  });
});
