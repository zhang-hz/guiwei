/**
 * 物品模型引用 DTO 单元测试（纯函数，无 IO）。
 *
 * 覆盖：精确可用映射（manifest/缩略图/当前发布摘要）、不可用显式状态、旧绑定摘要回落，
 * 以及解析结果缺失时不伪造可用状态。
 */
import { describe, expect, it } from 'vitest';

import { modelRefDto } from '../../src/modules/items/item-dto.js';
import type { ItemModelResolution } from '../../src/modules/items/item-model-resolution.js';
import type { ItemDetailRow } from '../../src/modules/items/repository.js';

/** 构造物品行（只保留模型 DTO 依赖的列）。 */
function row(overrides: Partial<ItemDetailRow> = {}): ItemDetailRow {
  return {
    model_id: '11111111-1111-7111-8111-111111111111',
    model_revision: null,
    model_revision_digest: null,
    model_override: { primaryColor: '#112233' },
    ...overrides,
  } as unknown as ItemDetailRow;
}

/** 构造精确可用解析结果。 */
function exactResolution(): ItemModelResolution {
  return {
    status: 'exact',
    reason: null,
    modelId: '11111111-1111-7111-8111-111111111111',
    modelName: '陶瓷马克杯',
    scope: 'family',
    revisionDigest: `sha256:${'a'.repeat(64)}`,
    currentRevisionDigest: `sha256:${'a'.repeat(64)}`,
    manifestUrl: `/api/v1/models/11111111-1111-7111-8111-111111111111/revisions/sha256:${'a'.repeat(64)}`,
    thumbUrl: `/api/v1/model-assets/${'b'.repeat(64)}`,
    irUrl: `/api/v1/model-assets/${'c'.repeat(64)}`,
    irHash: 'c'.repeat(64),
    stats: { nodes: 10, parts: 2, triangles: 100 },
    displayDimsCm: { w: 9, h: 9, d: 10.5 },
  };
}

describe('modelRefDto', () => {
  it('精确可用：返回模型元数据、当前发布摘要、manifest 与覆盖参数', () => {
    const dto = modelRefDto(row(), exactResolution());
    expect(dto.modelId).toBe('11111111-1111-7111-8111-111111111111');
    expect(dto.modelName).toBe('陶瓷马克杯');
    expect(dto.scope).toBe('family');
    expect(dto.revisionDigest).toBe(`sha256:${'a'.repeat(64)}`);
    expect(dto.currentRevisionDigest).toBe(`sha256:${'a'.repeat(64)}`);
    expect(dto.manifestUrl).toContain('/revisions/sha256:');
    expect(dto.thumbUrl).toContain('/model-assets/');
    expect(dto.overrides).toEqual({ primaryColor: '#112233' });
    expect(dto.resolvedStatus).toBe('exact');
    expect(dto.unavailableReason).toBeNull();
  });

  it('不可用：显式状态与原因，不提供渲染地址', () => {
    const resolution: ItemModelResolution = {
      ...exactResolution(),
      status: 'unavailable',
      reason: 'asset_missing',
      thumbUrl: null,
      irUrl: null,
      irHash: null,
      stats: null,
      displayDimsCm: null,
    };
    const dto = modelRefDto(row(), resolution);
    expect(dto.resolvedStatus).toBe('unavailable');
    expect(dto.unavailableReason).toBe('asset_missing');
    expect(dto.thumbUrl).toBeNull();
    expect(dto.manifestUrl).toContain('/revisions/');
  });

  it('解析结果缺失（未解析的旧调用）：不伪造 exact，绑定摘要回落物理列', () => {
    const dto = modelRefDto(
      row({ model_revision_digest: `sha256:${'d'.repeat(64)}` }),
      undefined,
    );
    expect(dto.resolvedStatus).toBe('unavailable');
    expect(dto.revisionDigest).toBe(`sha256:${'d'.repeat(64)}`);
  });
});
