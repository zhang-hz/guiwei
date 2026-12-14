/**
 * 全量权限矩阵、元数据对账与行为用例骨架自测。
 *
 * 保护四件事：
 * 1. 矩阵覆盖 data-and-api §7 全部写端点且无重复，权限标签/头部标记统计符合 ADR-155 修订后口径；
 * 2. reconcile 工具能归一化路径差异、比较 x-permission/x-idempotency-key-required/x-if-match-required 元数据，
 *    并对真实 OpenAPI 生成物给出 0 端点差异与 0 元数据差异；
 * 3. 行为骨架（幂等/If-Match/IDOR/self/AI 开关/限流/P1）数量与期望结构符合修订后的规格；
 * 4. 冲突码、version 递增、限流口径等 ADR-155 关键语义在骨架中按端点区分，避免真实用例误判。
 */

import { describe, expect, it } from 'vitest';

import {
  ALL_ROLES,
  CROSS_FAMILY_CASES,
  PERMISSION_ROLES,
  ROLE_MATRIX_CASES,
  SELF_OWNERSHIP_CASES,
  casesAllowedForRole,
  casesDeniedForRole,
  formatReconcileReport,
  loadOpenApiDocument,
  normalizeEndpointPath,
  readOpenApiOperationMetadata,
  reconcileWithOpenApi,
  summarizeCoverage,
  type RoleMatrixCase,
} from '../security/role-matrix';
import {
  RATE_LIMIT_CASES,
  VERSION_INCREMENT_RULES,
  buildAiFeatureSwitchCases,
  buildCrossFamilyIdorCases,
  buildIdempotencyReplayCases,
  buildIfMatchConflictCases,
  buildP1BoundaryBehaviorCases,
  buildSelfOwnershipCases,
  summarizeBehaviorSkeleton,
} from '../security/behavior-cases';

describe('全量权限矩阵（§7 全部写端点）', () => {
  it('覆盖全部写端点（含账号治理、模型生命周期与分类标签端点）、无重复、权限类别合法', () => {
    expect(ROLE_MATRIX_CASES.length).toBe(164);

    const keys = ROLE_MATRIX_CASES.map((entry) => `${entry.method} ${normalizeEndpointPath(entry.path)}`);
    expect(new Set(keys).size).toBe(ROLE_MATRIX_CASES.length);

    const validCategories = new Set(Object.keys(PERMISSION_ROLES));
    for (const entry of ROLE_MATRIX_CASES) {
      expect(validCategories.has(entry.permission.category)).toBe(true);
      expect(entry.permission.label.length).toBeGreaterThan(0);
    }
  });

  it('模块、权限标签与头部标记统计符合 ADR-155 修订口径', () => {
    const coverage = summarizeCoverage();
    expect(coverage.totalCases).toBe(164);
    expect(coverage.byModule.auth).toBe(26);
    expect(coverage.byModule.family).toBe(12);
    expect(coverage.byModule.spaces).toBe(11);
    expect(coverage.byModule.containers).toBe(8);
    expect(coverage.byModule.items).toBe(20);
    expect(coverage.byModule.inventory).toBe(8);
    expect(coverage.byModule.catalog).toBe(7);
    expect(coverage.byModule.ai).toBe(6);
    expect(coverage.byModule.media).toBe(5);
    expect(coverage.byModule.models).toBe(17);
    expect(coverage.byModule.admin).toBe(26);
    expect(coverage.byModule.labels).toBe(11);
    // 幂等必填覆盖创建/库存/模型生命周期/账号治理等写端点；If-Match 覆盖版本化资源写。
    expect(coverage.idempotencyRequired).toBe(59);
    expect(coverage.ifMatchRequired).toBe(27);
    expect(coverage.p1Boundary).toBe(7);
    expect(coverage.byPermission).toEqual({
      public: 10,
      member: 19,
      self: 12,
      edit: 75,
      manage: 33,
      owner: 15,
    });
  });

  it('角色期望符合权限标签映射（owner/admin/editor/viewer）', () => {
    expect(PERMISSION_ROLES.edit).toEqual(['owner', 'admin', 'editor']);
    expect(PERMISSION_ROLES.manage).toEqual(['owner', 'admin']);
    expect(PERMISSION_ROLES.owner).toEqual(['owner']);

    // /me/preferences 按 ADR-155 ② 统一为 self，角色集合不变。
    const preferences = ROLE_MATRIX_CASES.find((entry) => entry.path === '/me/preferences');
    expect(preferences?.permission.category).toBe('self');
    expect(SELF_OWNERSHIP_CASES.some((entry) => entry.path === '/me/preferences')).toBe(true);

    expect(casesDeniedForRole('owner')).toHaveLength(0);
    expect(casesDeniedForRole('admin').every((entry) => entry.permission.category === 'owner')).toBe(true);
    expect(
      casesDeniedForRole('editor').every((entry) => ['manage', 'owner'].includes(entry.permission.category)),
    ).toBe(true);
    expect(
      casesDeniedForRole('viewer').every((entry) => ['edit', 'manage', 'owner'].includes(entry.permission.category)),
    ).toBe(true);
    expect(
      casesAllowedForRole('viewer').every((entry) => ['member', 'self'].includes(entry.permission.category)),
    ).toBe(true);
    for (const role of ALL_ROLES) {
      expect(casesAllowedForRole(role).length).toBeGreaterThan(0);
    }
  });

  it('可读取 OpenAPI 扩展字段（x-permission/x-idempotency-key-required/x-if-match-required）', () => {
    const document = loadOpenApiDocument();
    const structure = readOpenApiOperationMetadata(document, 'PUT', '/cabinets/:id/structure');
    expect(structure?.permission).toBe('editor');
    expect(structure?.idempotencyKeyRequired).toBe(true);
    expect(structure?.ifMatchRequired).toBe(true);

    const preferences = readOpenApiOperationMetadata(document, 'PATCH', '/me/preferences');
    expect(preferences?.permission).toBe('self');

    const missing = readOpenApiOperationMetadata(document, 'POST', '/definitely/missing');
    expect(missing).toBeUndefined();
  });

  it('路径归一化抹平规格与 OpenAPI 的表述差异', () => {
    expect(normalizeEndpointPath('/api/v1/cabinets/{cabinetId}/structure')).toBe('/cabinets/{}/structure');
    expect(normalizeEndpointPath('/cabinets/:id/structure/')).toBe('/cabinets/{}/structure');
    expect(normalizeEndpointPath('/cabinets/:id?strategy=inbox')).toBe('/cabinets/{}');
    expect(normalizeEndpointPath('/api/v1')).toBe('/');
    expect(normalizeEndpointPath('/items')).toBe('/items');
  });

  it('reconcile 同时识别端点差异与元数据差异', () => {
    const syntheticCases: RoleMatrixCase[] = [
      {
        module: 'spaces',
        method: 'PUT',
        path: '/cabinets/:id',
        permission: { category: 'edit', label: '编辑' },
        requiresIdempotency: false,
        requiresIfMatch: true,
      },
      {
        module: 'items',
        method: 'PATCH',
        path: '/items/:id',
        permission: { category: 'edit', label: '编辑' },
        requiresIdempotency: false,
        requiresIfMatch: true,
      },
      {
        module: 'spaces',
        method: 'DELETE',
        path: '/rooms/:id',
        permission: { category: 'edit', label: '编辑' },
        requiresIdempotency: false,
        requiresIfMatch: false,
      },
    ];
    const document = {
      paths: {
        '/api/v1/cabinets/{cabinetId}': {
          put: {
            'x-permission': 'editor',
            'x-if-match-required': true,
            'x-idempotency-key-required': false,
          },
        },
        // 故意把 items 的 If-Match 标为 false，验证元数据差异可被发现。
        '/api/v1/items/{itemId}': {
          patch: { 'x-permission': 'editor', 'x-if-match-required': false },
        },
        '/api/v1/rooms/{roomId}': {
          post: { 'x-permission': 'editor', 'x-if-match-required': false },
        },
      },
    };

    const report = reconcileWithOpenApi(document, syntheticCases);
    expect(report.matrixTotal).toBe(3);
    expect(report.openApiTotalOperations).toBe(3);
    expect(report.openApiWriteTotal).toBe(3);
    expect(report.matched).toBe(2);
    expect(report.unregisteredInMatrix).toHaveLength(1);
    expect(report.missingFromOpenApi.map((entry) => entry.path)).toEqual(['/rooms/:id']);
    expect(report.coverageRatio).toBeCloseTo(2 / 3, 3);
    expect(report.metadataMismatches).toHaveLength(1);
    expect(report.metadataMismatches[0]).toMatchObject({
      method: 'PATCH',
      path: '/items/:id',
      field: 'x-if-match-required',
      matrixValue: true,
      openApiValue: false,
    });
    const formatted = formatReconcileReport(report);
    expect(formatted).toContain('元数据差异：1');
    expect(formatted).toContain('矩阵待 OpenAPI 补齐：1');
  });

  it('真实 OpenAPI 生成物端点与元数据全量一致', () => {
    const report = reconcileWithOpenApi(loadOpenApiDocument());
    expect(report.matrixTotal).toBe(164);
    expect(report.openApiTotalOperations).toBe(243);
    expect(report.openApiWriteTotal).toBe(164);
    expect(report.openApiReadTotal).toBe(79);
    expect(report.matched).toBe(164);
    expect(report.coverageRatio).toBe(1);
    expect(report.missingFromOpenApi).toHaveLength(0);
    expect(report.unregisteredInMatrix).toHaveLength(0);
    expect(report.metadataMismatches).toHaveLength(0);
    expect(report.metadataCoverage).toEqual({
      total: 164,
      permissionPresent: 164,
      idempotencyPresent: 59,
      ifMatchPresent: 27,
      idempotencyTrue: 59,
      ifMatchTrue: 27,
    });
    const formatted = formatReconcileReport(report);
    expect(formatted).toContain('元数据差异：0');
    expect(formatted).toContain('矩阵与 OpenAPI 端点及元数据全量一致');
  });
});

describe('行为用例骨架（ADR-155 修订口径）', () => {
  it('骨架数量与矩阵/审计修订一致', () => {
    const summary = summarizeBehaviorSkeleton();
    expect(summary.idempotencyReplay).toBe(59);
    expect(summary.ifMatchConflict).toBe(27);
    expect(summary.crossFamilyIdor).toBe(CROSS_FAMILY_CASES.length);
    expect(summary.crossFamilyIdor).toBe(18);
    expect(summary.selfOwnership).toBe(2);
    expect(summary.aiSwitch).toBe(9);
    expect(summary.p1Boundary).toBe(7);
    expect(summary.rateLimitGroups).toBe(13);
    expect(summary.total).toBe(
      summary.idempotencyReplay +
        summary.ifMatchConflict +
        summary.crossFamilyIdor +
        summary.selfOwnership +
        summary.aiSwitch +
        summary.p1Boundary +
        summary.rateLimitGroups,
    );
    expect(summary.total).toBe(135);
  });

  it('幂等重放与 P1 边界用例带 phase 标记', () => {
    const idempotency = buildIdempotencyReplayCases();
    expect(idempotency).toHaveLength(59);
    for (const testCase of idempotency) {
      expect(testCase.expectations.replay.replayedHeader).toBe('idempotent-replayed');
      expect(testCase.expectations.keyReuseWithDifferentBody.status).toBe(409);
      expect(['p0', 'p1']).toContain(testCase.phase);
    }
    const p1Idempotency = idempotency.filter((testCase) => testCase.phase === 'p1');
    expect(p1Idempotency.map((testCase) => testCase.path)).toEqual([
      '/items/:id/borrow',
      '/items/:id/return',
    ]);

    const p1Boundary = buildP1BoundaryBehaviorCases();
    expect(p1Boundary).toHaveLength(7);
    expect(p1Boundary.every((testCase) => testCase.acceptance === 'permission-404-minimal')).toBe(true);
  });

  it('If-Match 冲突码与 version 递增按端点区分', () => {
    const ifMatchCases = buildIfMatchConflictCases();
    expect(ifMatchCases).toHaveLength(27);
    for (const testCase of ifMatchCases) {
      expect(testCase.expectations.missingIfMatch.status).toBe(428);
      expect(testCase.expectations.staleIfMatch.requiredFields).toEqual(['current', 'currentVersion']);
      expect(testCase.expectations.staleIfMatch.code).toBe(testCase.conflictCode);
      expect(testCase.expectations.matchingIfMatch).toBe(
        testCase.versionIncrements ? 'succeeds-and-version-increments' : 'succeeds-version-not-asserted',
      );
    }

    const findCase = (method: string, path: string) =>
      ifMatchCases.find((testCase) => testCase.method === method && testCase.path === path);

    expect(findCase('PUT', '/cabinets/:id/structure')?.conflictCode).toBe('STRUCTURE_CONFLICT');
    expect(findCase('POST', '/items/:id/inventory/take')?.conflictCode).toBe('STOCK_CONFLICT');
    expect(findCase('PATCH', '/items/:id/lots/:lotId')?.conflictCode).toBe('STOCK_CONFLICT');
    expect(findCase('PATCH', '/items/:id/lots/:lotId')?.versionIncrements).toBe(false);

    expect(findCase('POST', '/items/:id/inventory/restock')?.versionIncrements).toBe(true);
    expect(findCase('DELETE', '/containers/:id')?.versionIncrements).toBe(false);
    // 第三方目录硬删除返回 204，无响应体可断言 version；只断言成功状态与资源消失。
    expect(findCase('DELETE', '/catalog/third-party-products/:id')?.conflictCode).toBe('CONFLICT');
    expect(findCase('DELETE', '/catalog/third-party-products/:id')?.versionIncrements).toBe(false);
    // ADR-155 ⑤：软删除递增 version；响应字段契约补齐前用 versionFieldNote 记录残余差异。
    expect(findCase('DELETE', '/cabinets/:id')?.versionIncrements).toBe(true);
    expect(findCase('DELETE', '/cabinets/:id')?.versionFieldNote).toBeTruthy();

    // 恢复不走 If-Match（只要求 Idempotency-Key），其版本语义由独立的版本规则表表达。
    for (const rule of VERSION_INCREMENT_RULES) {
      if (rule.path === '/items/:id/restore') {
        expect(rule).toMatchObject({ versionIncrements: true, responseVersionField: 'required' });
      }
      if (rule.path === '/items/:id/lots/:lotId') {
        expect(rule).toMatchObject({ versionIncrements: false, responseVersionField: 'not-asserted' });
      }
    }
    expect(VERSION_INCREMENT_RULES.some((rule) => rule.path === '/items/:id')).toBe(true);
  });

  it('跨家庭 IDOR 覆盖资源类用例，移除不可执行的 PATCH /family', () => {
    const idorCases = buildCrossFamilyIdorCases();
    expect(idorCases).toHaveLength(18);
    expect(idorCases.some((testCase) => testCase.method === 'PATCH' && testCase.pathTemplate === '/family')).toBe(
      false,
    );
    const paths = idorCases.map((testCase) => testCase.pathTemplate);
    expect(paths).toContain('/items/:victimItemId/lots/:victimLotId');
    expect(paths).toContain('/family/export/:victimExportJobId');
    expect(paths).toContain('/models/:victimModelId/revisions/:victimRevision/document');
    for (const testCase of idorCases) {
      expect(testCase.expectations.status).toBe(404);
      expect(testCase.expectations.noExistenceLeak).toBe(true);
    }
  });

  it('self ownership 与 AI 三态开关骨架完整', () => {
    const selfCases = buildSelfOwnershipCases();
    expect(selfCases).toHaveLength(2);
    expect(selfCases.find((testCase) => testCase.resource === '会话')?.expectedStatus).toBe(404);
    expect(selfCases.find((testCase) => testCase.resource === '个人偏好')?.expectation).toBe('implicit-self-scope');

    const aiCases = buildAiFeatureSwitchCases();
    expect(aiCases).toHaveLength(9);
    expect(new Set(aiCases.map((testCase) => testCase.state))).toEqual(
      new Set(['deployment-disabled', 'family-disabled', 'member-not-granted', 'provider-failure', 'quota-exhausted']),
    );
    expect(
      aiCases.find(
        (testCase) => testCase.state === 'deployment-disabled' && testCase.endpoint.path === '/ai/recognize',
      )?.expectations,
    ).toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
    expect(
      aiCases.find((testCase) => testCase.endpoint.path === '/models/generate')?.expectations,
    ).toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
    expect(
      aiCases.find((testCase) => testCase.state === 'member-not-granted')?.expectations,
    ).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(
      aiCases.find(
        (testCase) => testCase.state === 'provider-failure' && testCase.endpoint.path === '/ai/search',
      )?.expectations,
    ).toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
  });

  it('限流/配额口径符合 ADR-155（含 Retry-After 与 Problem.requestId）', () => {
    expect(RATE_LIMIT_CASES).toHaveLength(13);
    const findGroup = (group: string) => RATE_LIMIT_CASES.find((testCase) => testCase.group === group);

    expect(findGroup('密码登录')).toMatchObject({ limit: 10, windowMs: 15 * 60 * 1000 });
    expect(findGroup('Passkey 登录')).toMatchObject({ limit: 20, windowMs: 15 * 60 * 1000 });
    expect(findGroup('邀请预校验（每家庭）')).toMatchObject({ limit: 5, windowMs: 60 * 60 * 1000, keyScope: 'family' });
    expect(findGroup('邀请创建（每 IP）')).toMatchObject({ limit: 10, keyScope: 'ip' });
    expect(findGroup('邀请接受（每 IP）')).toMatchObject({ limit: 10, windowMs: 60 * 60 * 1000, keyScope: 'ip' });
    expect(findGroup('上传会话创建（每家庭）')?.concurrencyNote).toBeTruthy();
    expect(findGroup('搜索（每用户）')).toMatchObject({ limit: 30, keyScope: 'user' });
    expect(findGroup('AI 找物（每家庭）')).toMatchObject({ limit: 10, keyScope: 'family' });
    expect(findGroup('结构校验/应用（每用户）')).toMatchObject({ limit: 30, keyScope: 'user' });
    expect(findGroup('结构校验/应用（每用户）')?.secondaryLimit).toMatchObject({ limit: 10, windowMs: 60 * 1000 });
    expect(findGroup('存储配额（每家庭）')).toMatchObject({
      unit: 'bytes',
      limit: 20 * 1024 ** 3,
      keyScope: 'family',
      expectations: { code: 'QUOTA_EXCEEDED' },
    });
    expect(findGroup('AI 能力月度配额（每家庭+能力）')).toMatchObject({
      limit: 300,
      keyScope: 'family+capability+month',
      expectations: { code: 'QUOTA_EXCEEDED' },
    });

    for (const testCase of RATE_LIMIT_CASES) {
      expect(testCase.expectations.status).toBe(429);
      expect(testCase.expectations.requiredHeaders).toContain('retry-after');
      expect(testCase.expectations.requiredProblemFields).toContain('requestId');
      expect(testCase.expectations.retryAfterMatchesHeader).toBe(true);
      expect(testCase.representativeEndpoints.length).toBeGreaterThan(0);
    }
  });
});
