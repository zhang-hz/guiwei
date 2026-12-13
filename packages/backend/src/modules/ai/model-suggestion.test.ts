/**
 * 模型建议能力单元测试（无数据库、无网络；假 Provider + 内存模型快照）。
 *
 * 覆盖：请求内模型索引进入系统提示、`item.model.find` 工具声明与 3 轮预算、至少一次成功工具调用、
 * 短码映射与校验、低置信/空索引/短码非法/Provider 失败的返回语义，以及不新增配额消耗。
 */
import { describe, expect, it, vi } from 'vitest';

import type {
  AiAvailability,
  AiModelSnapshotModel,
  AiModelSnapshotPort,
  AiProviderPort,
  AiProviderRequest,
  AiProviderResult,
} from './types';
import type { UnitOfWork } from '../../db/uow';
import { createAiCapabilityService, type AiCapabilityServiceOptions } from './ai-service';

/** 三层可用。 */
const available: AiAvailability = {
  deploymentEnabled: true,
  familyEnabled: true,
  memberAvailable: true,
};

/** 家庭作用域（不连接数据库）。 */
const scope = {
  familyId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  memberId: '00000000-0000-4000-8000-000000000003',
  role: 'owner' as const,
};

/** 不连接数据库的 UoW：用量记账失败按契约只记日志，不影响建议结果。 */
const noDatabaseUow = {
  async run(): Promise<never> {
    throw new Error('单元测试不连接数据库');
  },
} as unknown as UnitOfWork;

/** 构造可见模型源行。 */
function model(
  overrides: Partial<AiModelSnapshotModel> & Pick<AiModelSnapshotModel, 'modelId' | 'name'>,
): AiModelSnapshotModel {
  return {
    scope: 'family',
    description: null,
    category: null,
    tags: [],
    revisionDigest: `sha256:${overrides.modelId}`,
    ...overrides,
  };
}

/** 默认快照：系统煎炒锅 + 家庭汤锅。 */
const defaultModels: readonly AiModelSnapshotModel[] = [
  model({ modelId: 'system-wok', scope: 'system', name: '煎炒锅', description: '深口炒锅' }),
  model({ modelId: 'family-soup', name: '汤锅', description: '煲汤锅' }),
];

/** 内存模型快照端口。 */
function snapshotPort(
  models: readonly AiModelSnapshotModel[],
  options: { readonly truncated?: boolean } = {},
): AiModelSnapshotPort {
  return {
    async read() {
      return { models, truncated: options.truncated ?? false };
    },
  };
}

/** Provider 成功结果。 */
function providerSuccess(text: string): AiProviderResult {
  return {
    ok: true,
    text,
    provider: 'mock',
    model: 'mock-chat',
    callVersion: 'cv1:mock/mock-chat#p=model-suggestion.v1#s=schema.v2',
    finishReason: 'stop',
    usage: { inputTokens: 100, outputTokens: 20, imageCount: 0 },
    costMicros: 0,
    latencyMs: 5,
    fallbackUsed: false,
  };
}

/** 构造假 Provider：按需先调用工具 handler，再返回最终输出。 */
function fakeProvider(options: {
  readonly final?: unknown;
  readonly fail?: boolean;
  readonly toolCalls?: number;
  readonly onRequest?: (request: AiProviderRequest) => void;
}): AiProviderPort {
  return {
    async complete(request) {
      options.onRequest?.(request);
      if (options.fail === true) {
        return {
          ok: false,
          kind: 'provider_error',
          message: '模拟失败',
          latencyMs: 7,
          provider: 'mock',
          model: 'mock-chat',
          callVersion: null,
        };
      }
      const handler = request.toolHandlers?.['item.model.find'];
      for (let index = 0; index < (options.toolCalls ?? 0); index += 1) {
        await handler?.(JSON.stringify({ queries: ['煎炒锅'], limit: 5 }));
      }
      return providerSuccess(JSON.stringify(options.final ?? {}));
    },
  };
}

/** 创建能力服务（假 Provider + 内存快照 + 不连接数据库的 UoW）。 */
function createService(overrides: Partial<AiCapabilityServiceOptions> = {}) {
  return createAiCapabilityService({
    uow: noDatabaseUow,
    provider: fakeProvider({ final: { code: 'M001', confidence: 0.9, reason: '名称匹配' } }),
    search: {
      async search() {
        return { results: [], suggestions: [] };
      },
    },
    modelSnapshot: snapshotPort(defaultModels),
    ...overrides,
  });
}

describe('suggestModel', () => {
  it('命中建议：系统提示含全量索引与工具说明，使用 3 轮预算并把短码映射为模型', async () => {
    let request: AiProviderRequest | undefined;
    const service = createService({
      provider: fakeProvider({
        final: { code: 'M001', confidence: 0.87, reason: '名称与用途一致' },
        toolCalls: 1,
        onRequest: (value) => {
          request = value;
        },
      }),
    });
    const response = await service.suggestModel(scope, available, {
      name: '煎炒锅',
      category: '厨房',
      tags: ['锅具'],
    });

    expect(response.reason).toBeNull();
    expect(response.suggestion).toEqual({
      modelId: 'system-wok',
      modelName: '煎炒锅',
      scope: 'system',
      revisionDigest: 'sha256:system-wok',
      confidence: 0.87,
      reason: '名称与用途一致',
    });
    expect(request?.tools?.map((tool) => tool.name)).toEqual(['item.model.find']);
    expect(request?.maxToolRounds).toBe(3);
    expect(request?.promptVersion).toBe('model-suggestion.v1');
    expect(Object.keys(request?.toolHandlers ?? {})).toEqual(['item.model.find']);
    const system = request?.messages.find((message) => message.role === 'system')?.content ?? '';
    expect(system).toContain('M001 煎炒锅');
    expect(system).toContain('M002 汤锅');
    expect(system).toContain('item.model.find');
    const user = request?.messages.find((message) => message.role === 'user')?.content ?? '';
    expect(user).toContain('"name":"煎炒锅"');
    expect(user).toContain('"category":"厨房"');
  });

  it('零工具调用 → tool_not_used（即使 AI 输出了合法短码）', async () => {
    const service = createService({
      provider: fakeProvider({ final: { code: 'M001', confidence: 0.95, reason: '猜测' } }),
    });
    await expect(
      service.suggestModel(scope, available, { name: '煎炒锅', tags: [] }),
    ).resolves.toEqual({ suggestion: null, reason: 'tool_not_used' });
  });

  it('置信度低于 0.6 → low_confidence', async () => {
    const service = createService({
      provider: fakeProvider({ final: { code: 'M001', confidence: 0.59, reason: '不确定' }, toolCalls: 1 }),
    });
    await expect(
      service.suggestModel(scope, available, { name: '煎炒锅', tags: [] }),
    ).resolves.toEqual({ suggestion: null, reason: 'low_confidence' });
  });

  it('短码不在本次快照 → invalid_model', async () => {
    const service = createService({
      provider: fakeProvider({ final: { code: 'M999', confidence: 0.9, reason: '不存在' }, toolCalls: 1 }),
    });
    await expect(
      service.suggestModel(scope, available, { name: '煎炒锅', tags: [] }),
    ).resolves.toEqual({ suggestion: null, reason: 'invalid_model' });
  });

  it('快照为空 → no_candidate，不调用 Provider', async () => {
    const complete = vi.fn();
    const service = createService({
      provider: { complete },
      modelSnapshot: snapshotPort([]),
    });
    await expect(
      service.suggestModel(scope, available, { name: '煎炒锅', tags: [] }),
    ).resolves.toEqual({ suggestion: null, reason: 'no_candidate' });
    expect(complete).not.toHaveBeenCalled();
  });

  it('快照超限 → 503 AI_UNAVAILABLE（不静默截断、不调用 Provider）', async () => {
    const complete = vi.fn();
    const tooMany = Array.from({ length: 801 }, (_, index) =>
      model({ modelId: `m-${index}`, name: `模型 ${index}` }),
    );
    const service = createService({
      provider: { complete },
      modelSnapshot: snapshotPort(tooMany),
    });
    await expect(
      service.suggestModel(scope, available, { name: '煎炒锅', tags: [] }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', statusCode: 503 });
    expect(complete).not.toHaveBeenCalled();
  });

  it('Provider 失败 → 503 AI_UNAVAILABLE Problem，不返回 200 空建议', async () => {
    const service = createService({ provider: fakeProvider({ fail: true }) });
    await expect(
      service.suggestModel(scope, available, { name: '煎炒锅', tags: [] }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', statusCode: 503 });
  });

  it('AI 关闭/成员未授予 → 503/403，不读取快照也不调用 Provider', async () => {
    const read = vi.fn();
    const service = createService({
      modelSnapshot: { read },
    });
    await expect(
      service.suggestModel(scope, { ...available, familyEnabled: false }, { name: '煎炒锅', tags: [] }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    await expect(
      service.suggestModel(scope, { ...available, memberAvailable: false }, { name: '煎炒锅', tags: [] }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(read).not.toHaveBeenCalled();
  });
});
