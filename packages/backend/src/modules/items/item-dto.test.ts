import { describe, expect, it } from 'vitest';

import { itemDto, modelRefDto, summaryDto } from './item-dto.js';
import type { ItemModelResolution } from './item-model-resolution.js';
import type { ItemDetailRow, ItemSummaryRow, Queryable } from './repository.js';

/**
 * 物品 DTO 映射单元测试（不连数据库）。
 *
 * 覆盖契约：`manufacturer`/`modelName` 读自 items 列（缺省 null）；模型引用只来自精确 revision
 * 解析结果（manifest/摘要/可用状态），不回退其他 revision/占位；摘要 DTO 不携带详情字段。
 */

/** 空查询执行器：照片/标签列表查询返回空数组。 */
const emptyDb: Queryable = {
  query: async () => ({ rows: [], rowCount: 0 }) as never,
};

/** 详情行夹具；默认模拟未绑定模型的旧数据。 */
function detailRow(overrides: Partial<ItemDetailRow> = {}): ItemDetailRow {
  return {
    id: 'item-1',
    cabinet_id: null,
    cell_id: null,
    container_id: null,
    name: '打印纸',
    description: null,
    category_id: null,
    quantity: '1',
    unit: '件',
    status: 'stored',
    brand: null,
    barcode: null,
    manufacturer: null,
    model_name: null,
    color: null,
    material: null,
    dimensions_cm: null,
    attributes: {},
    packaging: null,
    specs: [],
    purchase_date: null,
    purchase_price_cents: null,
    currency: null,
    warranty_until: null,
    expires_at: null,
    model_id: null,
    model_revision: null,
    model_revision_digest: null,
    model_override: {},
    last_used_at: null,
    last_moved_at: null,
    split_from_item_id: null,
    version: 1,
    created_by: null,
    updated_by: null,
    deleted_by: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    deleted_at: null,
    category_path: null,
    room_id: null,
    cell_key: null,
    is_favorite: false,
    ...overrides,
  } as ItemDetailRow;
}

/** 摘要行夹具。 */
function summaryRow(overrides: Partial<ItemSummaryRow> = {}): ItemSummaryRow {
  return {
    ...detailRow(),
    photo_count: 0,
    ...overrides,
  } as ItemSummaryRow;
}

/** 精确可用解析结果。 */
function exactResolution(): ItemModelResolution {
  return {
    status: 'exact',
    reason: null,
    modelId: 'mdl-1',
    modelName: '陶瓷马克杯',
    scope: 'family',
    revisionDigest: `sha256:${'a'.repeat(64)}`,
    currentRevisionDigest: `sha256:${'a'.repeat(64)}`,
    manifestUrl: `/api/v1/models/mdl-1/revisions/sha256:${'a'.repeat(64)}`,
    thumbUrl: `/api/v1/model-assets/${'b'.repeat(64)}`,
    irUrl: `/api/v1/model-assets/${'c'.repeat(64)}`,
    irHash: 'c'.repeat(64),
    stats: { nodes: 10, parts: 2, triangles: 100 },
    displayDimsCm: { w: 9, h: 9, d: 10.5 },
  };
}

describe('modelRefDto', () => {
  it('精确可用：暴露模型元数据/摘要/manifest/覆盖参数', () => {
    const ref = modelRefDto(
      {
        model_id: 'mdl-1',
        model_revision: null,
        model_revision_digest: `sha256:${'a'.repeat(64)}`,
        model_override: { primaryColor: '#112233' },
      },
      exactResolution(),
    );
    expect(ref).toMatchObject({
      modelId: 'mdl-1',
      modelName: '陶瓷马克杯',
      scope: 'family',
      revisionDigest: `sha256:${'a'.repeat(64)}`,
      currentRevisionDigest: `sha256:${'a'.repeat(64)}`,
      resolvedStatus: 'exact',
      unavailableReason: null,
      overrides: { primaryColor: '#112233' },
    });
    expect(ref['manifestUrl']).toContain('/revisions/sha256:');
  });

  it('不可用：标记状态与原因，不提供渲染地址', () => {
    const ref = modelRefDto(
      { model_id: 'mdl-1', model_revision: null, model_revision_digest: null, model_override: {} },
      {
        ...exactResolution(),
        status: 'unavailable',
        reason: 'asset_missing',
        thumbUrl: null,
        irUrl: null,
        irHash: null,
        stats: null,
        displayDimsCm: null,
      },
    );
    expect(ref['resolvedStatus']).toBe('unavailable');
    expect(ref['unavailableReason']).toBe('asset_missing');
    expect(ref['thumbUrl']).toBeNull();
  });
});

describe('itemDto', () => {
  it('未绑定模型：model=null，且不携带回退字段', async () => {
    const dto = await itemDto(emptyDb, detailRow());
    expect(dto.model).toBeNull();
    expect(dto).not.toHaveProperty('modelFallback');
  });

  it('已绑定模型：model 来自精确解析，物品真实尺寸不复制模型展示尺寸', async () => {
    const dto = await itemDto(
      emptyDb,
      detailRow({
        model_id: 'mdl-1',
        model_revision_digest: `sha256:${'a'.repeat(64)}`,
        dimensions_cm: { w: 10, h: 5, d: 3 },
      }),
      undefined,
      exactResolution(),
    );
    expect(dto.model).toMatchObject({
      modelId: 'mdl-1',
      resolvedStatus: 'exact',
      revisionDigest: `sha256:${'a'.repeat(64)}`,
    });
    expect(dto.dimensionsCm).toEqual({ w: 10, h: 5, d: 3 });
  });

  it('详情返回 manufacturer/modelName', async () => {
    const dto = await itemDto(emptyDb, detailRow({ manufacturer: '清风', model_name: '3 层 100 抽' }));
    expect(dto.manufacturer).toBe('清风');
    expect(dto.modelName).toBe('3 层 100 抽');
  });

  it('旧数据缺列为 null 而不是 undefined', async () => {
    const dto = await itemDto(emptyDb, detailRow({ manufacturer: null, model_name: null }));
    expect(dto).toHaveProperty('manufacturer', null);
    expect(dto).toHaveProperty('modelName', null);
  });
});

describe('summaryDto', () => {
  it('摘要 DTO 不携带详情字段但保留模型引用', () => {
    const dto = summaryDto(
      summaryRow({
        model_id: 'mdl-1',
        model_revision_digest: `sha256:${'a'.repeat(64)}`,
      }),
      exactResolution(),
    );
    expect(dto.model).toMatchObject({ modelId: 'mdl-1', resolvedStatus: 'exact' });
    expect(dto).not.toHaveProperty('manufacturer');
    expect(dto).not.toHaveProperty('description');
  });
});
