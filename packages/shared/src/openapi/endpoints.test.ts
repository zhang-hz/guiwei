/**
 * 域端点注册完整性测试（data-and-api §7.1–§7.7）。
 *
 * 覆盖：域端点数量、operationId 唯一、路径格式、权限标签合法、幂等/If-Match 标记与 §7.17 一致、
 * 全部引用可解析、关键端点存在。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7；implementation/index §8（契约门禁）。
 */
import { describe, expect, it } from 'vitest';

import { collectGuiweiRegistrations } from './document.js';
import { DOMAIN_ENDPOINTS } from './domains.js';
import type { PermissionTag } from './types.js';

/** 合法权限标签。 */
const PERMISSIONS: readonly PermissionTag[] = ['public', 'member', 'editor', 'admin', 'owner', 'self'];

/** 按路径查找端点。 */
function findEndpoint(method: string, path: string) {
  return DOMAIN_ENDPOINTS.find((entry) => entry.method === method && entry.path === path);
}

describe('域端点注册', () => {
  it('全部域端点共 240 个且 operationId 唯一（§7.1–§7.17）', () => {
    expect(DOMAIN_ENDPOINTS).toHaveLength(240);
    const operationIds = DOMAIN_ENDPOINTS.map((entry) => entry.operationId);
    expect(new Set(operationIds).size).toBe(operationIds.length);
    const keys = DOMAIN_ENDPOINTS.map((entry) => `${entry.method} ${entry.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('整组重排的集合不一致显式登记为 409 CONFLICT', () => {
    const reorder = findEndpoint('post', '/rooms/reorder');
    expect(reorder?.responses.some((response) => response.status === 409)).toBe(true);
  });

  it('无响应体成功操作登记 204 且不登记响应 schema（ADR-160）', () => {
    const noContentOperations = [
      ['delete', '/auth/sessions/{id}'],
      ['post', '/auth/logout'],
      ['post', '/auth/pair/deny'],
      ['delete', '/family/members/{id}'],
      ['delete', '/family/invitations/{id}'],
      ['post', '/family/transfer-owner'],
      ['delete', '/family/deletion-request'],
      ['delete', '/rooms/{id}'],
      ['delete', '/containers/{id}/purge'],
      ['delete', '/items/{id}/purge'],
      ['delete', '/catalog/family-products/{id}'],
      ['post', '/media/uploads/{id}/abort'],
    ] as const;
    for (const [method, path] of noContentOperations) {
      const entry = findEndpoint(method, path);
      expect(entry, `${method} ${path}`).toBeDefined();
      const response = entry?.responses.find((item) => item.status === 204);
      expect(response?.schema, `${method} ${path} 204 无响应体`).toBeUndefined();
      expect(entry?.responses.some((item) => item.status === 200)).toBe(false);
    }
  });

  it('认证/校验错误码在对应端点显式登记（ADR-160）', () => {
    const expectations = [
      ['post', '/auth/register/begin', 403, 'BOOTSTRAP_CLOSED'],
      ['post', '/auth/passkey/finish', 401, 'AUTH_CHALLENGE_INVALID'],
      ['post', '/auth/recovery/change', 401, 'RECOVERY_CODE_INVALID'],
      ['post', '/auth/recovery/passkey/begin', 401, 'RECOVERY_CODE_INVALID'],
      ['get', '/auth/session', 401, 'SESSION_REVOKED'],
      ['patch', '/family', 428, 'PRECONDITION_REQUIRED'],
      ['delete', '/family/members/{id}', 409, 'LAST_OWNER_REQUIRED'],
      ['post', '/family/transfer-owner', 409, 'LAST_OWNER_REQUIRED'],
    ] as const;
    for (const [method, path, status, code] of expectations) {
      const entry = findEndpoint(method, path);
      const response = entry?.responses.find((item) => item.status === status);
      expect(response?.description, `${method} ${path} ${code}`).toContain(code);
      expect(response?.schema).toBe('Problem');
    }
  });

  it('全部端点路径以 / 开头且权限标签合法', () => {
    for (const entry of DOMAIN_ENDPOINTS) {
      expect(entry.path.startsWith('/')).toBe(true);
      expect(PERMISSIONS).toContain(entry.permission);
      expect(entry.tags.length).toBeGreaterThan(0);
      expect(entry.responses.length).toBeGreaterThan(0);
    }
  });

  it('幂等与 If-Match 标记与 §7.17 必填表一致（抽样关键端点）', () => {
    expect(findEndpoint('post', '/items')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('post', '/items/{id}/move')?.ifMatchRequired).toBe(true);
    expect(findEndpoint('post', '/items/{id}/move')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('put', '/cabinets/{id}/structure')?.ifMatchRequired).toBe(true);
    expect(findEndpoint('put', '/cabinets/{id}/structure')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('post', '/containers/{id}/move')?.ifMatchRequired).toBe(true);
    expect(findEndpoint('post', '/items/{id}/inventory/take')?.ifMatchRequired).toBe(true);
    expect(findEndpoint('post', '/items/{id}/inventory/take')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('post', '/auth/invite/{token}/accept')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('post', '/family/export')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('patch', '/items/{id}/lots/{lotId}')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('delete', '/items/{id}/lots/{lotId}')?.idempotencyKeyRequired).toBe(true);
    expect(findEndpoint('post', '/items/{id}/inventory/repack')?.ifMatchRequired).toBe(true);
    expect(findEndpoint('patch', '/family')?.ifMatchRequired).toBe(true);
    expect(findEndpoint('patch', '/rooms/{id}')?.ifMatchRequired).toBe(true);
    expect(findEndpoint('post', '/items')?.ifMatchRequired).toBeUndefined();
    expect(findEndpoint('get', '/items')?.idempotencyKeyRequired).toBeUndefined();
  });

  it('关键端点路径与文档一致', () => {
    const expected: readonly [string, string][] = [
      ['post', '/auth/register/begin'],
      ['get', '/auth/session'],
      ['post', '/family'],
      ['patch', '/family'],
      ['get', '/rooms'],
      ['post', '/cabinets'],
      ['get', '/cabinets/{id}/scene'],
      ['put', '/cabinets/{id}/structure'],
      ['get', '/locations/tree'],
      ['get', '/cells/{cellKey}'],
      ['post', '/cells/{cellKey}/containers'],
      ['post', '/containers/{id}/move'],
      ['get', '/items'],
      ['post', '/items/{id}/move'],
      ['get', '/items/{id}/history'],
      ['post', '/items/{id}/photos'],
      ['post', '/items/{id}/inventory/take'],
      ['get', '/items/{id}/lots/fefo-suggestion'],
      ['patch', '/items/{id}/lots/{lotId}'],
      ['get', '/catalog/resolve'],
      ['get', '/search'],
      ['post', '/media/uploads/{id}/complete'],
      ['get', '/models'],
      ['post', '/models/{modelId}/targets/{targetId}/runs'],
      ['get', '/admin/model-library/state'],
      ['post', '/ai/search'],
      ['get', '/notify/notifications'],
      ['post', '/notify/clear'],
      ['get', '/jobs/{id}'],
      ['get', '/jobs/{id}/events'],
      ['get', '/home/summary'],
      ['get', '/admin/stats'],
    ];
    for (const [method, path] of expected) {
      expect(findEndpoint(method, path), `${method.toUpperCase()} ${path}`).toBeDefined();
    }
  });

  it('完整注册项全部引用与标签可解析（构建器校验通过）', () => {
    const registrations = collectGuiweiRegistrations();
    const schemaNames = new Set(registrations.schemas.map((entry) => entry.name));
    const tagNames = new Set(registrations.tags.map((entry) => entry.name));
    for (const entry of registrations.endpoints) {
      for (const tag of entry.tags) {
        expect(tagNames.has(tag)).toBe(true);
      }
      for (const reference of [
        entry.params,
        entry.query,
        entry.body,
        ...entry.responses.map((response) => response.schema),
      ]) {
        if (reference !== undefined) {
          expect(schemaNames.has(reference), `${entry.operationId} → ${reference}`).toBe(true);
        }
      }
    }
    expect(registrations.endpoints).toHaveLength(242);
  });
});
