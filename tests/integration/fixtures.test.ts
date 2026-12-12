/**
 * 测试夹具与辅助依赖的契约用例（不连接数据库）。
 *
 * 这些用例保护测试基建自身：夹具 ID 必须稳定唯一、可注入时钟必须可复现、
 * 种子接口必须在未接入时显式失败、Fastify inject 辅助必须正确解析 JSON 与 Problem+JSON。
 * 若这些契约被无声破坏，后续业务测试会出现难以定位的假失败。
 */

import { describe, expect, it } from 'vitest';

import { createManualClock } from '../fixtures/clock';
import { FAMILY_ROLES, createIdentityFixtureSet } from '../fixtures/identity';
import { SEED_NAMES, SeedNotAvailableError, deriveRandomSeed, loadSeedFixture } from '../fixtures/seeds';
import {
  type InjectableApp,
  type InjectRequest,
  expectProblemJson,
  injectJson,
  readResponseHeader,
} from '../helpers/fastify-inject';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe('测试夹具契约', () => {
  it('家庭/角色夹具稳定、唯一且覆盖双家庭四种角色', () => {
    const identity = createIdentityFixtureSet();
    const { alpha, beta } = identity.families;

    expect(alpha.id).not.toBe(beta.id);
    expect(identity.membersOf(alpha.id)).toHaveLength(FAMILY_ROLES.length);
    expect(identity.membersOf(beta.id)).toHaveLength(FAMILY_ROLES.length);

    const allMembers = [...Object.values(identity.members.alpha), ...Object.values(identity.members.beta)];
    expect(new Set(allMembers.map((member) => member.id)).size).toBe(allMembers.length);
    expect(new Set(allMembers.map((member) => member.id)).size).toBe(FAMILY_ROLES.length * 2);
    expect(allMembers.map((member) => member.role).sort()).toEqual(
      [...FAMILY_ROLES, ...FAMILY_ROLES].sort(),
    );

    const crossFamily = identity.crossFamilyPair();
    expect(crossFamily.attacker.familyId).toBe(alpha.id);
    expect(crossFamily.victim.familyId).toBe(beta.id);
    expect(crossFamily.attacker.familyId).not.toBe(crossFamily.victim.familyId);
    expect(crossFamily.attacker.id).not.toBe(crossFamily.victim.id);

    // 稳定 ID 迁移到真实表后会作为 uuid 主键使用，必须在形状上合法。
    for (const id of [alpha.id, beta.id, ...allMembers.map((member) => member.id)]) {
      expect(id).toMatch(UUID_PATTERN);
    }

    // 同一调用内修改返回数组不应污染下一次夹具创建。
    identity.membersOf(alpha.id).length = 0;
    expect(createIdentityFixtureSet().membersOf(alpha.id)).toHaveLength(FAMILY_ROLES.length);
  });

  it('可注入时钟与种子接口可复现且未接入时显式失败', () => {
    const clock = createManualClock('2026-01-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(clock.advance(90 * 60 * 1000).toISOString()).toBe('2026-01-01T01:30:00.000Z');
    expect(clock.set('2026-03-01T12:00:00.000Z').toISOString()).toBe('2026-03-01T12:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-03-01T12:00:00.000Z');

    expect(SEED_NAMES).toEqual(['minimal', 'demo', 'edge', 'stress', 'empty']);
    expect(deriveRandomSeed('demo')).toBe(deriveRandomSeed('demo'));
    expect(deriveRandomSeed('demo')).not.toBe(deriveRandomSeed('stress'));
    expect(deriveRandomSeed('demo')).toBeGreaterThanOrEqual(0);
    expect(deriveRandomSeed('demo')).toBeLessThan(2 ** 32);
    expect(() => loadSeedFixture('demo')).toThrow(SeedNotAvailableError);
  });

  it('Fastify inject 辅助解析 JSON 与 Problem+JSON', async () => {
    const fakeApp: InjectableApp = {
      async inject(request: InjectRequest) {
        if (request.url === '/ok') {
          return {
            statusCode: 200,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ok: true }),
            // 测试替身需要匹配 InjectableApp 的泛型 `json<T>()` 契约（真实 Fastify inject 同样如此）。
            json: <T = unknown>() => ({ ok: true }) as T,
          };
        }
        return {
          statusCode: 404,
          headers: { 'content-type': 'application/problem+json' },
          body: JSON.stringify({ status: 404, title: '未找到', detail: '资源不存在' }),
          json: <T = unknown>() =>
            ({ status: 404, title: '未找到', detail: '资源不存在' }) as T,
        };
      },
    };

    const ok = await injectJson<{ ok: boolean }>(fakeApp, { method: 'GET', url: '/ok' });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toEqual({ ok: true });
    expect(readResponseHeader(ok, 'content-type')).toBe('application/json');

    const problem = await injectJson<Record<string, unknown>>(fakeApp, { method: 'GET', url: '/missing' });
    expect(problem.statusCode).toBe(404);
    expect(expectProblemJson(problem)).toEqual({ status: 404, title: '未找到', detail: '资源不存在' });
  });
});
