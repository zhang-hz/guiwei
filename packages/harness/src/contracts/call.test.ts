/**
 * 调用版本契约测试：稳定序列化、版本段允许 `/`、非法字符拒绝与审计解析约定。
 *
 * 覆盖：历史格式逐字节不变；`clay-author/5` 这类注册表原始版本原样进入 `#p=`/`#s=`；
 * 空白、`#` 与身份段 `/` 仍被拒绝；审计侧「首个 `#` + 首个 `/`」解析对新旧字符串一致。
 */
import { describe, expect, it } from 'vitest';

import { serializeCallVersion, type CallVersionDescriptor } from './call.js';

/** 基准描述符；默认值即不含 `/` 的历史格式。 */
function descriptor(overrides: Partial<CallVersionDescriptor> = {}): CallVersionDescriptor {
  return {
    provider: 'deepseek',
    model: 'deepseek-flash',
    promptVersion: 'recognize.v2',
    outputSchemaVersion: 'schema.v2',
    generationParams: { temperature: 0.2, maxOutputTokens: 4_000 },
    ...overrides,
  };
}

/** 审计消费方的最小解析结果（测试用，不构成第二套生产契约）。 */
interface SplitCallVersion {
  readonly provider: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly outputSchemaVersion: string;
  readonly generationParams: string | null;
}

/**
 * 按调用版本文法解析：先取首个 `#` 前的身份段，再按首个 `/` 拆 provider/model，剩余按 `#` 分段。
 *
 * @remarks 该函数只验证「消费方按文档文法解析不会被版本段中的 `/` 误导」；
 * 版本段允许 `/`，因此禁止对整串按 `/` 全量切分。
 */
function splitCallVersion(value: string): SplitCallVersion {
  const prefix = 'cv1:';
  if (!value.startsWith(prefix)) {
    throw new Error('调用版本缺少 cv1 前缀');
  }
  const firstHash = value.indexOf('#');
  if (firstHash < 0) {
    throw new Error('调用版本缺少版本段');
  }
  const identity = value.slice(prefix.length, firstHash);
  const slash = identity.indexOf('/');
  if (slash <= 0 || slash === identity.length - 1) {
    throw new Error('调用版本身份段必须为 provider/model');
  }
  const model = identity.slice(slash + 1);
  if (model.includes('/')) {
    throw new Error('模型名不得含 /');
  }
  const segments = new Map<string, string>();
  for (const segment of value.slice(firstHash + 1).split('#')) {
    const equals = segment.indexOf('=');
    if (equals <= 0) {
      throw new Error(`非法版本段：${segment}`);
    }
    segments.set(segment.slice(0, equals), segment.slice(equals + 1));
  }
  return {
    provider: identity.slice(0, slash),
    model,
    promptVersion: segments.get('p') ?? '',
    outputSchemaVersion: segments.get('s') ?? '',
    generationParams: segments.get('g') ?? null,
  };
}

describe('serializeCallVersion', () => {
  it('历史格式逐字节稳定', () => {
    expect(serializeCallVersion(descriptor())).toBe(
      'cv1:deepseek/deepseek-flash#p=recognize.v2#s=schema.v2#g=m=4000,t=0.2',
    );
  });

  it('版本段中的 / 原样保留（不做 sanitize）', () => {
    const value = serializeCallVersion(
      descriptor({
        promptVersion: 'clay-author/5',
        outputSchemaVersion: 'clay-author-tools/1',
      }),
    );
    expect(value).toBe(
      'cv1:deepseek/deepseek-flash#p=clay-author/5#s=clay-author-tools/1#g=m=4000,t=0.2',
    );
  });

  it('版本段含 / 不影响身份段与段数', () => {
    const value = serializeCallVersion(
      descriptor({
        promptVersion: 'clay-evaluate/4',
        outputSchemaVersion: 'clay-evaluation-output/2',
      }),
    );
    // p/s/g 三段；版本段内的 / 不产生额外 # 段。
    expect(value.split('#')).toHaveLength(4);
    expect(splitCallVersion(value)).toEqual({
      provider: 'deepseek',
      model: 'deepseek-flash',
      promptVersion: 'clay-evaluate/4',
      outputSchemaVersion: 'clay-evaluation-output/2',
      generationParams: 'm=4000,t=0.2',
    });
  });

  it('同一描述符稳定；版本不同即字符串不同（缓存与审计键唯一）', () => {
    const base = serializeCallVersion(descriptor());
    expect(serializeCallVersion(descriptor())).toBe(base);
    const slashVersion = serializeCallVersion(descriptor({ promptVersion: 'clay-author/5' }));
    const dashVersion = serializeCallVersion(descriptor({ promptVersion: 'clay-author-5' }));
    expect(slashVersion).not.toBe(base);
    expect(slashVersion).not.toBe(dashVersion);
  });

  it('历史字符串与含 / 字符串都按首个 # / 首个 / 解析', () => {
    expect(
      splitCallVersion('cv1:deepseek/deepseek-chat#p=find-parse.v1#s=schema.v1'),
    ).toEqual({
      provider: 'deepseek',
      model: 'deepseek-chat',
      promptVersion: 'find-parse.v1',
      outputSchemaVersion: 'schema.v1',
      generationParams: null,
    });
    expect(
      splitCallVersion('cv1:deepseek/deepseek-chat#p=clay-evaluate/4#s=clay-evaluation-output/2#g=m=2048,t=0'),
    ).toEqual({
      provider: 'deepseek',
      model: 'deepseek-chat',
      promptVersion: 'clay-evaluate/4',
      outputSchemaVersion: 'clay-evaluation-output/2',
      generationParams: 'm=2048,t=0',
    });
  });

  it('版本段拒绝空白与 #，身份段额外拒绝 / 和空值', () => {
    const invalid: Partial<CallVersionDescriptor>[] = [
      { promptVersion: 'clay author/5' },
      { promptVersion: 'clay\tauthor/5' },
      { promptVersion: 'clay#author/5' },
      { promptVersion: '' },
      { outputSchemaVersion: 'clay-author-tools 1' },
      { outputSchemaVersion: 'clay\n-author-tools/1' },
      { outputSchemaVersion: 'clay#author-tools/1' },
      { outputSchemaVersion: '' },
      { provider: 'deep seek' },
      { provider: 'deep#seek' },
      { provider: 'deep/seek' },
      { provider: '' },
      { model: 'deep seek' },
      { model: 'deep#seek' },
      { model: 'deep/seek' },
      { model: '' },
    ];
    for (const override of invalid) {
      expect(() => serializeCallVersion(descriptor(override))).toThrow();
    }
  });
});
