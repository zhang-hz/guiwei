/**
 * 认证/家庭真实链路用例入口（P3a 认证域落地前预置）。
 *
 * 当前状态：真实链路已启用（`auth-family.real.test.ts` + `vitest.real-link.config.ts`，真实 DB/HTTP）；
 * 本文件保留「用例清单自检」（无后端可运行）与 `cases.ts` 的 40 条唯一清单来源，避免重复维护。
 *
 * P3a（后端 task-25）完成后已按 `ENABLE_CHECKLIST` 启用；WebAuthn 成功链路留浏览器 E2E/真机。
 * 分组自检（不需要后端）先运行：保证用例数量、分组覆盖、契约偏差说明与切换清单完整。
 */

import { describe, expect, it } from 'vitest';

import {
  CONTRACT_NOTES,
  ENABLE_CHECKLIST,
  buildAuthFamilyCases,
  summarizeAuthFamilyCases,
} from './cases.ts';

const cases = buildAuthFamilyCases();
const summary = summarizeAuthFamilyCases(cases);

describe('认证/家庭用例清单自检（无后端也可运行）', () => {
  it('用例数量与分组覆盖达到 P3a 预定范围', () => {
    expect(summary.total).toBeGreaterThanOrEqual(40);
    expect(summary.byGroup.auth).toBeGreaterThanOrEqual(4);
    expect(summary.byGroup.session).toBeGreaterThanOrEqual(4);
    expect(summary.byGroup.passkey).toBeGreaterThanOrEqual(2);
    expect(summary.byGroup.invite).toBeGreaterThanOrEqual(6);
    expect(summary.byGroup.recovery).toBeGreaterThanOrEqual(12);
    expect(summary.byGroup.family).toBeGreaterThanOrEqual(6);
    expect(summary.byGroup.preferences).toBeGreaterThanOrEqual(2);
    expect(summary.byGroup.auth + summary.byGroup.session + summary.byGroup.passkey + summary.byGroup.invite +
      summary.byGroup.recovery + summary.byGroup.family + summary.byGroup.preferences).toBe(summary.total);
  });

  it('无重复 caseId，且关键前置/错误码覆盖完整', () => {
    const ids = cases.map((testCase) => testCase.caseId);
    expect(new Set(ids).size).toBe(ids.length);

    const codes = new Set(cases.map((testCase) => testCase.expectations.code).filter(Boolean));
    for (const required of [
      'INVALID_CREDENTIALS',
      'AUTH_REQUIRED',
      'SESSION_REVOKED',
      'AUTH_CHALLENGE_INVALID',
      'INVITE_INVALID',
      'RECOVERY_CODE_INVALID',
      'PRECONDITION_REQUIRED',
      'CONFLICT',
      'FORBIDDEN',
      'LAST_OWNER_REQUIRED',
      'RATE_LIMITED',
      'VALIDATION_FAILED',
    ]) {
      expect(codes.has(required)).toBe(true);
    }

    expect(summary.requiresIdempotencyKey).toBeGreaterThanOrEqual(1);
    expect(summary.requiresIfMatch).toBeGreaterThanOrEqual(2);
    expect(summary.requiresClock).toBeGreaterThanOrEqual(1);
  });

  it('契约偏差说明与启用清单完整', () => {
    const noteValues = Object.values(CONTRACT_NOTES);
    expect(noteValues.length).toBeGreaterThanOrEqual(5);
    expect(noteValues.every((note) => note.length > 0)).toBe(true);
    expect(ENABLE_CHECKLIST.length).toBeGreaterThanOrEqual(5);
    expect(ENABLE_CHECKLIST.join('\n')).toContain('describe.skip');
    expect(ENABLE_CHECKLIST.join('\n')).toContain('test:integration');
  });
});

/**
 * 真实链路执行入口：`tests/security/auth/auth-family.real.test.ts`（vitest.real-link.config.ts）。
 * 本文件保留清单自检；`cases.ts` 仍是 40 条用例的唯一清单来源（避免重复维护）。
 */
