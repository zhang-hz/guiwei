/**
 * API 行为用例骨架（幂等 / If-Match / 跨家庭 IDOR / self ownership / AI 开关 / 限流 / P1 边界）。
 *
 * 目的：在 P3 后端接口可用之前，把行为级测试的「用例数据与期望」固定下来，先可编译、可审阅；
 * 后端实现后由 `tests/unit/api-behavior-skeleton.test.ts` 的 todo 转为真实链路用例，
 * 只替换执行方式（发请求 + 断言），不重新设计用例矩阵。
 *
 * 权威依据（ADR-155 裁决后的现行契约）：
 * - data-and-api §6.3（幂等）、§6.4/§7.17（If-Match 与冲突码）、§6.6（权限/跨家庭 404）、
 *   §6.7（限流与配额）、§6.9（SSE 取消终态）、§7.10（AI 可用性三态）、§8（错误码）、§10（P1 边界）；
 * - 冲突码按端点：结构 apply=`STRUCTURE_CONFLICT`、库存/批次=`STOCK_CONFLICT`、其余=`CONFLICT`；
 * - 软删除/恢复递增 `version` 并在响应返回（ADR-155 ⑤）；无版本字段的端点只断言状态/资源状态；
 * - P1 边界（ADR-151/155）：矩阵保留，行为验收只做权限/跨家庭 404 最小面，不验收写副作用；
 * - 429 断言：`Retry-After` 头 + Problem 体 `requestId`（`retryAfter` 与头一致），
 *   限流 `RATE_LIMITED`、配额 `QUOTA_EXCEEDED`。
 *
 * 边界：本文件只描述期望与请求形状，不启动服务器、不依赖后端实现，也不定义第二套错误码枚举。
 */

import {
  CROSS_FAMILY_CASES,
  ROLE_MATRIX_CASES,
  SELF_OWNERSHIP_CASES,
  type CrossFamilyCase,
  type RoleMatrixCase,
  type SelfOwnershipCase,
  type WriteMethod,
} from './role-matrix.ts';

/** 写端点请求实例化时的通用形状：`:id` 等由测试夹具提供真实资源 ID。 */
export interface BehaviorRequestTemplate {
  readonly caseId: string;
  readonly method: WriteMethod;
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  /** `p1` 用例只验收权限/404 最小面，不验收写副作用（ADR-151/155）。 */
  readonly phase: 'p0' | 'p1';
}

function behaviorRequest(prefix: string, entry: RoleMatrixCase): BehaviorRequestTemplate {
  return {
    caseId: `${prefix}-${entry.method}-${entry.path}`.replace(/[^a-zA-Z0-9_-]+/gu, '-'),
    method: entry.method,
    path: entry.path,
    ...(entry.query ? { query: entry.query } : {}),
    phase: entry.phase ?? 'p0',
  };
}

/** 单条幂等重放用例：同键同哈希命中重放；不同请求体复用同键 → 409 IDEMPOTENCY_KEY_REUSED。 */
export interface IdempotencyReplayCase extends BehaviorRequestTemplate {
  readonly permissionCategory: RoleMatrixCase['permission']['category'];
  readonly expectations: {
    readonly firstRequest: 'executes-once';
    readonly replay: {
      readonly sameStatus: true;
      readonly sameBody: true;
      readonly replayedHeader: 'idempotent-replayed';
    };
    readonly keyReuseWithDifferentBody: { readonly status: 409; readonly code: 'IDEMPOTENCY_KEY_REUSED' };
  };
}

/** If-Match 冲突用例：缺失 428、过期 409（按端点领域子码）、匹配成功。 */
export interface IfMatchConflictCase extends BehaviorRequestTemplate {
  /** 过期 If-Match 的期望错误码（ADR-155 ④）。 */
  readonly conflictCode: 'CONFLICT' | 'STRUCTURE_CONFLICT' | 'STOCK_CONFLICT';
  /** 成功写入后是否断言资源 version 递增（ADR-155 ⑤；无版本字段端点不断言）。 */
  readonly versionIncrements: boolean;
  /** 版本字段契约待补齐说明（仅软删除等已知残余差异使用）。 */
  readonly versionFieldNote?: string;
  readonly expectations: {
    readonly missingIfMatch: { readonly status: 428; readonly code: 'PRECONDITION_REQUIRED' };
    readonly staleIfMatch: {
      readonly status: 409;
      readonly code: 'CONFLICT' | 'STRUCTURE_CONFLICT' | 'STOCK_CONFLICT';
      readonly requiredFields: readonly ['current', 'currentVersion'];
    };
    readonly matchingIfMatch: 'succeeds-and-version-increments' | 'succeeds-version-not-asserted';
  };
}

/** 跨家庭 IDOR 用例：统一 404，不泄露资源存在性。 */
export interface CrossFamilyIdorCase {
  readonly caseId: string;
  readonly resource: string;
  readonly method: CrossFamilyCase['method'];
  readonly pathTemplate: string;
  readonly expectations: {
    readonly status: 404;
    readonly noExistenceLeak: true;
  };
}

/** self ownership 用例：同家庭成员不能操作我的 self 资源。 */
export interface SelfOwnershipBehaviorCase {
  readonly caseId: string;
  readonly resource: string;
  readonly method: SelfOwnershipCase['method'];
  readonly pathTemplate: string;
  readonly expectation: SelfOwnershipCase['expectation'];
  readonly expectedStatus?: 404;
  readonly note: string;
}

/** AI 可用性三态/降级骨架（§7.10「AI HTTP 语义」）。 */
export type AiAvailabilityState =
  | 'deployment-disabled'
  | 'family-disabled'
  | 'member-not-granted'
  | 'provider-failure'
  | 'quota-exhausted';

/** 单条 AI 开关/降级期望。 */
export interface AiSwitchCase {
  readonly caseId: string;
  readonly state: AiAvailabilityState;
  readonly endpoint: { readonly method: 'POST'; readonly path: string };
  readonly expectations: {
    readonly status: number;
    readonly mode?: 'disabled' | 'keyword' | 'basic_stats' | 'degraded' | 'draft';
    readonly fallback?: 'manual' | 'keyword' | null;
    readonly code?: 'FORBIDDEN' | 'AI_UNAVAILABLE' | 'QUOTA_EXCEEDED';
  };
  readonly note: string;
}

/** P1 边界行为用例：仅权限/404 最小面，写副作用不验收。 */
export interface P1BoundaryBehaviorCase {
  readonly caseId: string;
  readonly method: WriteMethod;
  readonly path: string;
  readonly permissionCategory: RoleMatrixCase['permission']['category'];
  readonly acceptance: 'permission-404-minimal';
  readonly note: string;
}

/** 限流用例：触发上限后返回 429，带 Retry-After 与 Problem.requestId（ADR-155 ③）。 */
export interface RateLimitCase {
  readonly group: string;
  /** 时间窗口；配额类（容量/月度）可为 undefined。 */
  readonly windowMs?: number;
  /** 限额数量；`unit=bytes` 时为字节数。 */
  readonly limit: number;
  readonly unit: 'requests' | 'bytes';
  readonly keyScope: 'account+ip' | 'ip' | 'family' | 'user' | 'user+family' | 'family+capability+month';
  /** 代表性端点（真实用例按组触发，不逐端点重复建桶）。 */
  readonly representativeEndpoints: readonly { readonly method: string; readonly path: string }[];
  readonly expectations: {
    readonly status: 429;
    readonly requiredHeaders: readonly ['retry-after'];
    readonly code: 'RATE_LIMITED' | 'QUOTA_EXCEEDED';
    readonly requiredProblemFields: readonly ['requestId'];
    /** Problem 体 `retryAfter` 必须与 `Retry-After` 头一致。 */
    readonly retryAfterMatchesHeader: true;
  };
  /** 无法用「窗口内次数」表达的约束（如并发数），留给集成/并发用例。 */
  readonly concurrencyNote?: string;
  /** 同组第二档限额（如结构操作另有家庭档）。 */
  readonly secondaryLimit?: { readonly limit: number; readonly windowMs: number; readonly keyScope: string };
}

/** 从矩阵推导幂等重放用例（以 §7.17 必填表为准，矩阵行内「幂等」标记即该表投影）。 */
export function buildIdempotencyReplayCases(
  cases: readonly RoleMatrixCase[] = ROLE_MATRIX_CASES,
): IdempotencyReplayCase[] {
  return cases
    .filter((entry) => entry.requiresIdempotency)
    .map((entry) => ({
      ...behaviorRequest('idem', entry),
      permissionCategory: entry.permission.category,
      expectations: {
        firstRequest: 'executes-once',
        replay: { sameStatus: true, sameBody: true, replayedHeader: 'idempotent-replayed' },
        keyReuseWithDifferentBody: { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' },
      },
    }));
}

/** 过期 If-Match 的冲突码（ADR-155 ④）。 */
function conflictCodeFor(entry: RoleMatrixCase): IfMatchConflictCase['conflictCode'] {
  if (entry.path === '/cabinets/:id/structure') return 'STRUCTURE_CONFLICT';
  if (entry.path.includes('/inventory/') || entry.path.includes('/lots')) return 'STOCK_CONFLICT';
  return 'CONFLICT';
}

/**
 * 成功写入后是否断言 version 递增：
 * - 批次（LotListResponse）与容器删除响应无单资源 version 字段 → 不断言；
 * - 其余版本化写（含 ADR-155 ⑤ 的软删除/恢复）按契约断言递增。
 */
function versionIncrementsFor(entry: RoleMatrixCase): boolean {
  if (entry.path.includes('/lots')) return false;
  // 204 无响应体，没有可断言的单资源 version 字段，只断言成功状态与资源消失。
  if (entry.method === 'DELETE' && entry.path === '/catalog/third-party-products/:id') return false;
  if (entry.method === 'DELETE' && entry.path === '/containers/:id') return false;
  return true;
}

/** 软删除端点的 version 响应字段说明（ADR-155 ⑤ 要求返回新 version，响应类型补齐前记录残余差异）。 */
function versionFieldNoteFor(entry: RoleMatrixCase): string | undefined {
  const isSoftDelete = entry.method === 'DELETE' && (entry.path === '/cabinets/:id' || entry.path === '/items/:id');
  if (!isSoftDelete) return undefined;
  return 'ADR-155 要求软删除响应返回新 version；当前响应类型未含 version 字段，契约补齐前真实用例只断言「递增语义/资源状态」，不断言响应 version';
}

/** 从矩阵推导 If-Match 冲突用例（以 §7.17 必填表为准）。 */
export function buildIfMatchConflictCases(
  cases: readonly RoleMatrixCase[] = ROLE_MATRIX_CASES,
): IfMatchConflictCase[] {
  return cases
    .filter((entry) => entry.requiresIfMatch)
    .map((entry) => {
      const conflictCode = conflictCodeFor(entry);
      const versionIncrements = versionIncrementsFor(entry);
      const versionFieldNote = versionFieldNoteFor(entry);
      return {
        ...behaviorRequest('ifmatch', entry),
        conflictCode,
        versionIncrements,
        ...(versionFieldNote ? { versionFieldNote } : {}),
        expectations: {
          missingIfMatch: { status: 428, code: 'PRECONDITION_REQUIRED' },
          staleIfMatch: {
            status: 409,
            code: conflictCode,
            requiredFields: ['current', 'currentVersion'],
          },
          matchingIfMatch: versionIncrements
            ? 'succeeds-and-version-increments'
            : 'succeeds-version-not-asserted',
        },
      };
    });
}

/**
 * 版本递增规则（ADR-155 ⑤，按端点区分）：软删除/恢复递增并返回新 version；
 * 无单资源 version 字段的端点（批次列表、容器删除响应）只断言状态与资源状态，
 * 不得为了「统一断言」而制造不存在的 version 期望。
 */
export interface VersionIncrementRule {
  readonly method: WriteMethod;
  readonly path: string;
  readonly versionIncrements: boolean;
  readonly responseVersionField: 'required' | 'not-asserted' | '待契约补齐';
  readonly note: string;
}

/** 关键版本语义端点清单（真实用例按此表生成 version 断言）。 */
export const VERSION_INCREMENT_RULES: readonly VersionIncrementRule[] = [
  {
    method: 'DELETE',
    path: '/cabinets/:id',
    versionIncrements: true,
    responseVersionField: '待契约补齐',
    note: '软删除递增 version（ADR-155 ⑤）；CabinetDeleteResponse 当前未含 version 字段，补齐前只断言递增语义',
  },
  {
    method: 'DELETE',
    path: '/items/:id',
    versionIncrements: true,
    responseVersionField: '待契约补齐',
    note: '软删除递增 version；当前响应 EmptyResponse，补齐前不断言响应 version',
  },
  {
    method: 'POST',
    path: '/items/:id/restore',
    versionIncrements: true,
    responseVersionField: 'required',
    note: '恢复递增 version 并在 ItemResponse.version 返回（§6.4）',
  },
  {
    method: 'DELETE',
    path: '/containers/:id',
    versionIncrements: false,
    responseVersionField: 'not-asserted',
    note: 'ContainerDeleteResponse 无单资源 version 字段，断言状态与资源状态',
  },
  {
    method: 'PATCH',
    path: '/items/:id/lots/:lotId',
    versionIncrements: false,
    responseVersionField: 'not-asserted',
    note: 'LotListResponse 无单资源 version 字段，断言批次集合状态',
  },
] as const;

/** 跨家庭 IDOR 用例（来自 role-matrix 基线清单，补充 caseId 便于参数化注册）。 */
export function buildCrossFamilyIdorCases(
  cases: readonly CrossFamilyCase[] = CROSS_FAMILY_CASES,
): CrossFamilyIdorCase[] {
  return cases.map((entry) => ({
    caseId: `idor-${entry.resource}-${entry.method}-${entry.path}`.replace(/[^a-zA-Z0-9_-]+/gu, '-'),
    resource: entry.resource,
    method: entry.method,
    pathTemplate: entry.path,
    expectations: { status: 404, noExistenceLeak: true },
  }));
}

/** self ownership 用例（同家庭成员不可操作我的资源；与 IDOR 同构、边界为用户）。 */
export function buildSelfOwnershipCases(
  cases: readonly SelfOwnershipCase[] = SELF_OWNERSHIP_CASES,
): SelfOwnershipBehaviorCase[] {
  return cases.map((entry) => ({
    caseId: `self-${entry.resource}-${entry.method}`.replace(/[^a-zA-Z0-9_-]+/gu, '-'),
    resource: entry.resource,
    method: entry.method,
    pathTemplate: entry.path,
    expectation: entry.expectation,
    ...(entry.expectedStatus !== undefined ? { expectedStatus: entry.expectedStatus } : {}),
    note: entry.note,
  }));
}

/**
 * AI 可用性开关用例（§7.10「AI HTTP 语义」）：
 * 部署级/家庭级关闭 → recognize/search 显式 503 `AI_UNAVAILABLE`；成员未授予 → 403 `FORBIDDEN`；
 * Provider 故障/输出非法 → 503 `AI_UNAVAILABLE`；配额耗尽 → 429 `QUOTA_EXCEEDED`。
 * 运行时 AI 不存在 200 降级形状（`mode=disabled/degraded`、`fallback=manual/keyword`）。
 */
export function buildAiFeatureSwitchCases(): AiSwitchCase[] {
  const cases: AiSwitchCase[] = [
    {
      caseId: 'ai-deployment-off-recognize',
      state: 'deployment-disabled',
      endpoint: { method: 'POST', path: '/ai/recognize' },
      expectations: { status: 503, code: 'AI_UNAVAILABLE' },
      note: '部署级 AI 关闭：识别返回 503，不返回禁用草稿',
    },
    {
      caseId: 'ai-family-off-recognize',
      state: 'family-disabled',
      endpoint: { method: 'POST', path: '/ai/recognize' },
      expectations: { status: 503, code: 'AI_UNAVAILABLE' },
      note: '家庭级 AI 关闭：与部署级关闭同语义',
    },
    {
      caseId: 'ai-deployment-off-search',
      state: 'deployment-disabled',
      endpoint: { method: 'POST', path: '/ai/search' },
      expectations: { status: 503, code: 'AI_UNAVAILABLE' },
      note: 'AI 找物不可用时返回明确错误，不自动降级关键词',
    },
    {
      caseId: 'ai-deployment-off-storage-advice',
      state: 'deployment-disabled',
      endpoint: { method: 'POST', path: '/ai/storage-advice' },
      expectations: { status: 200, mode: 'basic_stats' },
      note: '收纳建议（P1 边界）降级为基础统计；运行时识别/找物不走此分支',
    },
    {
      caseId: 'ai-deployment-off-model-generate',
      state: 'deployment-disabled',
      endpoint: { method: 'POST', path: '/models/generate' },
      expectations: { status: 503, code: 'AI_UNAVAILABLE' },
      note: '模型生成在 AI 关闭时显式不可用（503）',
    },
    {
      caseId: 'ai-member-not-granted-recognize',
      state: 'member-not-granted',
      endpoint: { method: 'POST', path: '/ai/recognize' },
      expectations: { status: 403, code: 'FORBIDDEN' },
      note: '成员未被授予 AI：前端禁用入口 + 403',
    },
    {
      caseId: 'ai-provider-failure-recognize',
      state: 'provider-failure',
      endpoint: { method: 'POST', path: '/ai/recognize' },
      expectations: { status: 503, code: 'AI_UNAVAILABLE' },
      note: 'Provider 故障返回 503 Problem，不返回降级草稿',
    },
    {
      caseId: 'ai-provider-failure-search',
      state: 'provider-failure',
      endpoint: { method: 'POST', path: '/ai/search' },
      expectations: { status: 503, code: 'AI_UNAVAILABLE' },
      note: 'Provider 故障返回 503 Problem，不自动切关键词',
    },
    {
      caseId: 'ai-quota-exhausted-search',
      state: 'quota-exhausted',
      endpoint: { method: 'POST', path: '/ai/search' },
      expectations: { status: 429, code: 'QUOTA_EXCEEDED' },
      note: '配额耗尽返回 429（带 retryAfter）',
    },
  ];
  return cases;
}

/** P1 边界行为用例（仅权限/跨家庭 404 最小面，不验收写副作用）。 */
export function buildP1BoundaryBehaviorCases(
  cases: readonly RoleMatrixCase[] = ROLE_MATRIX_CASES,
): P1BoundaryBehaviorCase[] {
  return cases
    .filter((entry) => entry.phase === 'p1')
    .map((entry) => ({
      caseId: `p1-${entry.method}-${entry.path}`.replace(/[^a-zA-Z0-9_-]+/gu, '-'),
      method: entry.method,
      path: entry.path,
      permissionCategory: entry.permission.category,
      acceptance: 'permission-404-minimal',
      note: 'P1 边界：矩阵保留；只验权限（403）与跨家庭 404，不验收写副作用',
    }));
}

/**
 * 限流用例（§6.7 默认限额 + ADR-155 ③ 口径）。真实执行需要可注入时钟或独立限流桶；
 * 当前固定「组 / 窗口 / 上限 / 键 / 代表端点 / 429 断言」。
 */
export const RATE_LIMIT_CASES: readonly RateLimitCase[] = [
  {
    group: '密码登录',
    windowMs: 15 * 60 * 1000,
    limit: 10,
    unit: 'requests',
    keyScope: 'account+ip',
    representativeEndpoints: [{ method: 'POST', path: '/auth/login/password' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: 'Passkey 登录',
    windowMs: 15 * 60 * 1000,
    limit: 20,
    unit: 'requests',
    keyScope: 'account+ip',
    representativeEndpoints: [
      { method: 'POST', path: '/auth/passkey/begin' },
      { method: 'POST', path: '/auth/passkey/finish' },
    ],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: '邀请预校验（每家庭）',
    windowMs: 60 * 60 * 1000,
    limit: 5,
    unit: 'requests',
    keyScope: 'family',
    representativeEndpoints: [{ method: 'GET', path: '/auth/invite/:token' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: '邀请创建（每 IP）',
    windowMs: 60 * 1000,
    limit: 10,
    unit: 'requests',
    keyScope: 'ip',
    representativeEndpoints: [{ method: 'POST', path: '/family/invitations' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: '邀请接受（每 IP）',
    windowMs: 60 * 60 * 1000,
    limit: 10,
    unit: 'requests',
    keyScope: 'ip',
    representativeEndpoints: [{ method: 'POST', path: '/auth/invite/:token/accept' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: '上传会话创建（每家庭）',
    windowMs: 60 * 60 * 1000,
    limit: 20,
    unit: 'requests',
    keyScope: 'family',
    representativeEndpoints: [{ method: 'POST', path: '/media/uploads' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
    concurrencyNote: '并发 3 不是窗口内次数，无法用本骨架断言；留给集成/并发用例（信号量或队列观测）',
  },
  {
    group: '写接口（每用户）',
    windowMs: 60 * 1000,
    limit: 120,
    unit: 'requests',
    keyScope: 'user',
    representativeEndpoints: [
      { method: 'POST', path: '/items' },
      { method: 'PATCH', path: '/items/:id' },
    ],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: '搜索（每用户）',
    windowMs: 60 * 1000,
    limit: 30,
    unit: 'requests',
    keyScope: 'user',
    representativeEndpoints: [{ method: 'GET', path: '/search' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: 'AI 找物（每家庭）',
    windowMs: 60 * 1000,
    limit: 10,
    unit: 'requests',
    keyScope: 'family',
    representativeEndpoints: [{ method: 'POST', path: '/ai/search' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: '结构校验/应用（每用户）',
    windowMs: 60 * 1000,
    limit: 30,
    unit: 'requests',
    keyScope: 'user',
    representativeEndpoints: [
      { method: 'POST', path: '/cabinets/:id/structure/validate' },
      { method: 'PUT', path: '/cabinets/:id/structure' },
    ],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
    secondaryLimit: { limit: 10, windowMs: 60 * 1000, keyScope: 'family' },
  },
  {
    group: '导出（每家庭）',
    windowMs: 60 * 60 * 1000,
    limit: 3,
    unit: 'requests',
    keyScope: 'family',
    representativeEndpoints: [
      { method: 'POST', path: '/family/export' },
      { method: 'POST', path: '/admin/items/exports' },
    ],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'RATE_LIMITED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: 'AI 能力月度配额（每家庭+能力）',
    windowMs: 31 * 24 * 60 * 60 * 1000,
    limit: 300,
    unit: 'requests',
    keyScope: 'family+capability+month',
    representativeEndpoints: [
      { method: 'POST', path: '/ai/recognize' },
      { method: 'POST', path: '/ai/items/complete' },
      { method: 'POST', path: '/ai/voice' },
    ],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'QUOTA_EXCEEDED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
  {
    group: '存储配额（每家庭）',
    limit: 20 * 1024 ** 3,
    unit: 'bytes',
    keyScope: 'family',
    representativeEndpoints: [{ method: 'POST', path: '/media/uploads' }],
    expectations: {
      status: 429,
      requiredHeaders: ['retry-after'],
      code: 'QUOTA_EXCEEDED',
      requiredProblemFields: ['requestId'],
      retryAfterMatchesHeader: true,
    },
  },
] as const;

/** 行为骨架总量摘要，用于文档与报告。 */
export interface BehaviorSkeletonSummary {
  readonly idempotencyReplay: number;
  readonly ifMatchConflict: number;
  readonly crossFamilyIdor: number;
  readonly selfOwnership: number;
  readonly aiSwitch: number;
  readonly p1Boundary: number;
  readonly rateLimitGroups: number;
  readonly total: number;
}

/** 统计行为骨架用例数量。 */
export function summarizeBehaviorSkeleton(): BehaviorSkeletonSummary {
  const idempotencyReplay = buildIdempotencyReplayCases().length;
  const ifMatchConflict = buildIfMatchConflictCases().length;
  const crossFamilyIdor = buildCrossFamilyIdorCases().length;
  const selfOwnership = buildSelfOwnershipCases().length;
  const aiSwitch = buildAiFeatureSwitchCases().length;
  const p1Boundary = buildP1BoundaryBehaviorCases().length;
  const rateLimitGroups = RATE_LIMIT_CASES.length;
  return {
    idempotencyReplay,
    ifMatchConflict,
    crossFamilyIdor,
    selfOwnership,
    aiSwitch,
    p1Boundary,
    rateLimitGroups,
    total:
      idempotencyReplay + ifMatchConflict + crossFamilyIdor + selfOwnership + aiSwitch + p1Boundary + rateLimitGroups,
  };
}
