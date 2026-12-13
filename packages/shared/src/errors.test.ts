/**
 * 错误码与警告码注册表测试。
 *
 * 覆盖：码表封闭、HTTP 状态合法、文案 key 固定、警告码与错误码分离。
 * 权威：data-and-api §8；不变量 CT-02（未注册码不得出现）。
 */
import { describe, expect, it } from 'vitest';

import {
  AI_FAILURE_CODES,
  AI_FAILURE_HTTP_CODES,
  AI_FAILURE_SUMMARIES,
  aiFailureErrorCode,
  ERROR_CATALOG,
  ERROR_CODES,
  errorCopyKey,
  isErrorCode,
  isRetryableAiFailure,
  RETRYABLE_AI_FAILURE_CODES,
  WARNING_CODES,
  WARNING_SUMMARIES,
  warningCopyKey,
} from './errors.js';
import { ErrorCode, WarningCode } from './errors-zod.js';

describe('ERROR_CATALOG', () => {
  it('码表覆盖全部错误码且元数据完整', () => {
    expect(Object.keys(ERROR_CATALOG).sort()).toEqual([...ERROR_CODES].sort());
    for (const code of ERROR_CODES) {
      const spec = ERROR_CATALOG[code];
      expect(spec.code).toBe(code);
      expect(spec.httpStatus).toBeGreaterThanOrEqual(400);
      expect(spec.httpStatus).toBeLessThanOrEqual(599);
      expect(spec.copyKey).toBe(`errors.${code}`);
      expect(spec.summary.length).toBeGreaterThan(0);
    }
  });

  it('HTTP 状态与注册表一致（抽样关键码）', () => {
    expect(ERROR_CATALOG.AUTH_REQUIRED.httpStatus).toBe(401);
    expect(ERROR_CATALOG.FORBIDDEN.httpStatus).toBe(403);
    expect(ERROR_CATALOG.NOT_FOUND.httpStatus).toBe(404);
    expect(ERROR_CATALOG.INVALID_CURSOR.httpStatus).toBe(400);
    expect(ERROR_CATALOG.PRECONDITION_REQUIRED.httpStatus).toBe(428);
    expect(ERROR_CATALOG.CONFLICT.httpStatus).toBe(409);
    expect(ERROR_CATALOG.VALIDATION_FAILED.httpStatus).toBe(422);
    expect(ERROR_CATALOG.UNSUPPORTED_FORMAT.httpStatus).toBe(415);
    expect(ERROR_CATALOG.PAYLOAD_TOO_LARGE.httpStatus).toBe(413);
    expect(ERROR_CATALOG.RATE_LIMITED.httpStatus).toBe(429);
    expect(ERROR_CATALOG.STORAGE_FULL.httpStatus).toBe(507);
    expect(ERROR_CATALOG.AI_UNAVAILABLE.httpStatus).toBe(503);
    expect(ERROR_CATALOG.INTERNAL.httpStatus).toBe(500);
  });

  it('未注册码无法通过 Zod 枚举', () => {
    expect(ErrorCode.safeParse('CAPACITY_EXCEEDED').success).toBe(false);
    expect(ErrorCode.safeParse('UNKNOWN_CODE').success).toBe(false);
    expect(ErrorCode.safeParse('CONFLICT').success).toBe(true);
    expect(isErrorCode('CONFLICT')).toBe(true);
    expect(isErrorCode('CAPACITY_EXCEEDED')).toBe(false);
  });

  it('errorCopyKey 固定为 errors.<CODE>', () => {
    expect(errorCopyKey('STOCK_INSUFFICIENT')).toBe('errors.STOCK_INSUFFICIENT');
  });
});

describe('警告码', () => {
  it('警告码与错误码分离且说明完整', () => {
    for (const warning of WARNING_CODES) {
      expect(ERROR_CATALOG).not.toHaveProperty(warning);
      expect(WARNING_SUMMARIES[warning].length).toBeGreaterThan(0);
      expect(warningCopyKey(warning)).toBe(`warnings.${warning}`);
    }
    expect(WarningCode.safeParse('CAPACITY_CHANGE').success).toBe(true);
    expect(WarningCode.safeParse('CAPACITY_EXCEEDED').success).toBe(false);
  });

  it('认证/校验类错误码的 HTTP 状态与 ADR-160 一致', () => {
    const expectations = [
      ['BOOTSTRAP_CLOSED', 403],
      ['AUTH_CHALLENGE_INVALID', 401],
      ['RECOVERY_CODE_INVALID', 401],
      ['SESSION_REVOKED', 401],
      ['PRECONDITION_REQUIRED', 428],
      ['LAST_OWNER_REQUIRED', 409],
    ] as const;
    for (const [code, status] of expectations) {
      expect(ERROR_CATALOG[code].httpStatus, code).toBe(status);
    }
  });
  it('不存在容量错误码（ADR-131）', () => {
    expect(ERROR_CODES.some((code) => code.includes('CAPACITY'))).toBe(false);
  });
});

describe('AI 失败分类码', () => {
  it('覆盖 19 个分类且与摘要一一对应', () => {
    expect(AI_FAILURE_CODES).toHaveLength(19);
    expect(new Set(AI_FAILURE_CODES).size).toBe(AI_FAILURE_CODES.length);
    expect(Object.keys(AI_FAILURE_SUMMARIES).sort()).toEqual([...AI_FAILURE_CODES].sort());
    for (const code of AI_FAILURE_CODES) {
      expect(AI_FAILURE_SUMMARIES[code].length).toBeGreaterThan(0);
    }
    expect(AI_FAILURE_CODES).toContain('revision_limit');
    expect(AI_FAILURE_CODES).toContain('canceled');
  });

  it('默认可重试分类与不可重试分类', () => {
    for (const code of RETRYABLE_AI_FAILURE_CODES) {
      expect(isRetryableAiFailure(code)).toBe(true);
    }
    expect(isRetryableAiFailure('provider_refusal')).toBe(false);
    expect(isRetryableAiFailure('validation_failed')).toBe(false);
    expect(isRetryableAiFailure('canceled')).toBe(false);
  });

  it('HTTP 映射只指向已注册错误码；canceled 不映射（ADR-155 SSE done）', () => {
    for (const errorCode of Object.values(AI_FAILURE_HTTP_CODES)) {
      expect(ERROR_CATALOG[errorCode]).toBeDefined();
    }
    expect(aiFailureErrorCode('rate_limited')).toBe('RATE_LIMITED');
    expect(aiFailureErrorCode('quota_exceeded')).toBe('QUOTA_EXCEEDED');
    expect(aiFailureErrorCode('permission_denied')).toBe('FORBIDDEN');
    expect(aiFailureErrorCode('budget_exceeded')).toBe('MODEL_BUDGET_EXCEEDED');
    expect(aiFailureErrorCode('canceled')).toBeNull();
    expect(aiFailureErrorCode('provider_refusal')).toBeNull();
    expect(aiFailureErrorCode('tool_failure')).toBeNull();
  });
});
