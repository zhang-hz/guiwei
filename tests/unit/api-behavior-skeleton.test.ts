/**
 * API 行为用例骨架（P3 后端接口落地前的 todo 注册）。
 *
 * 这里只把 `tests/security/behavior-cases.ts` 的用例注册成 `it.todo`：
 * - 现在可运行、可审阅，且不会误报通过（todo 不计入断言通过）；
 * - P3 后端域落地后，把对应 todo 改为真实用例（api-client + 角色夹具 + 数据库断言），
 *   用例编号与期望直接从 behavior-cases 读取，不重新设计矩阵；
 * - P1 边界单独分组：只验收权限/404 最小面，不验收写副作用（ADR-151/155）。
 */

import { describe, it } from 'vitest';

import {
  RATE_LIMIT_CASES,
  buildAiFeatureSwitchCases,
  buildCrossFamilyIdorCases,
  buildIdempotencyReplayCases,
  buildIfMatchConflictCases,
  buildP1BoundaryBehaviorCases,
  buildSelfOwnershipCases,
} from '../security/behavior-cases';

const idempotencyCases = buildIdempotencyReplayCases();
const ifMatchCases = buildIfMatchConflictCases();
const idorCases = buildCrossFamilyIdorCases();
const selfOwnershipCases = buildSelfOwnershipCases();
const aiSwitchCases = buildAiFeatureSwitchCases();
const p1BoundaryCases = buildP1BoundaryBehaviorCases();

describe('P3 API 行为用例骨架（后端接口未落地，全部 todo）', () => {
  describe('幂等重放', () => {
    for (const testCase of idempotencyCases) {
      it.todo(
        `${testCase.method} ${testCase.path} → 同键重放同响应 + Idempotent-Replayed` +
          `${testCase.phase === 'p1' ? '（P1 边界：不验收）' : ''}`,
      );
    }
  });

  describe('If-Match 冲突（冲突码按端点：CONFLICT / STRUCTURE_CONFLICT / STOCK_CONFLICT）', () => {
    for (const testCase of ifMatchCases) {
      it.todo(
        `${testCase.method} ${testCase.path} → 缺失 428 / 过期 409 ${testCase.conflictCode}` +
          `${testCase.versionIncrements ? ' / 成功后 version 递增' : ' / 不断言 version'}`,
      );
    }
  });

  describe('跨家庭 IDOR（统一 404，不泄露存在性）', () => {
    for (const testCase of idorCases) {
      it.todo(`${testCase.resource}：${testCase.method} ${testCase.pathTemplate} → 404`);
    }
  });

  describe('self ownership（同家庭成员不可操作我的资源）', () => {
    for (const testCase of selfOwnershipCases) {
      it.todo(`${testCase.resource}：${testCase.method} ${testCase.pathTemplate} → ${testCase.expectation}`);
    }
  });

  describe('AI 可用性与明确错误（§7.10）', () => {
    for (const testCase of aiSwitchCases) {
      it.todo(
        `${testCase.state}：${testCase.endpoint.method} ${testCase.endpoint.path} → ` +
          `${testCase.expectations.status}` +
          `${testCase.expectations.mode ? ` mode=${testCase.expectations.mode}` : ''}` +
          `${testCase.expectations.code ? ` code=${testCase.expectations.code}` : ''}`,
      );
    }
  });

  describe('限流与配额（429 + Retry-After + Problem.requestId）', () => {
    for (const testCase of RATE_LIMIT_CASES) {
      it.todo(
        `${testCase.group} → ${testCase.limit}${testCase.unit === 'bytes' ? 'B' : ' 次'}` +
          `${testCase.windowMs ? `/${Math.round(testCase.windowMs / 1000)}s` : ''} 后 429 ${testCase.expectations.code}`,
      );
    }
  });

  describe('P1 边界（仅权限/404 最小面，不验收写副作用）', () => {
    for (const testCase of p1BoundaryCases) {
      it.todo(`P1：${testCase.method} ${testCase.path}（${testCase.permissionCategory}）→ 权限/404`);
    }
  });
});
