/**
 * 物品域契约测试（data-and-api §7.6）。
 *
 * 覆盖：物品详情/摘要/创建/修改/移动/拆分/收藏/借还/历史/照片/模型绑定字段对照与边界。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.6；ADR-145（收藏按成员）。
 */
import { describe, expect, it } from 'vitest';

import {
  AddPhotosRequest,
  BorrowRequest,
  CreateItemRequest,
  FavoriteRequest,
  FavoriteResponse,
  ItemDTO,
  ItemHistoryEvent,
  ItemModelRef,
  ItemsQuery,
  ItemSummaryDTO,
  MoveItemRequest,
  PatchItemModelRequest,
  PatchItemRequest,
  PhotoParams,
  PhotosResponse,
  SplitItemRequest,
  UpdatePhotoRequest,
} from './items.js';
import { itemSample } from './__fixtures__/dto-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

describe('物品域字段对照', () => {
  it('详情与摘要字段与文档一致', () => {
    expectShapeKeys(ItemDTO, [
      'id',
      'cabinetId',
      'roomId',
      'cellKey',
      'containerId',
      'name',
      'description',
      'categoryId',
      'categoryPath',
      'tags',
      'quantity',
      'unit',
      'status',
      'brand',
      'barcode',
      'manufacturer',
      'modelName',
      'color',
      'material',
      'dimensionsCm',
      'attributes',
      'packaging',
      'specs',
      'purchaseDate',
      'purchasePriceCents',
      'currency',
      'warrantyUntil',
      'expiresAt',
      'model',
      'photos',
      'isFavorite',
      'activeBorrow',
      'inventory',
      'lots',
      'lastUsedAt',
      'lastMovedAt',
      'splitFromItemId',
      'deletedAt',
      'purgeAt',
      'deletedBy',
      'version',
      'createdAt',
      'updatedAt',
    ]);
    expectShapeKeys(ItemSummaryDTO, [
      'id',
      'name',
      'categoryPath',
      'quantity',
      'unit',
      'status',
      'cellKey',
      'containerId',
      'photos',
      'model',
      'isFavorite',
      'inventory',
      'deletedAt',
      'purgeAt',
      'deletedBy',
      'version',
      'updatedAt',
    ]);
    expectShapeKeys(ItemsQuery, [
      'cursor',
      'limit',
      'status',
      'roomId',
      'cabinetId',
      'containerId',
      'cellKey',
      'category',
      'categoryId',
      'tag',
      'tagId',
      'favorite',
      'low',
      'expiring',
      'borrowed',
      'inbox',
      'trash',
      'q',
      'sort',
    ]);
  });

  it('请求字段与文档一致', () => {
    expectShapeKeys(PatchItemRequest, [
      'name',
      'description',
      'categoryId',
      'tagIds',
      'brand',
      'barcode',
      'manufacturer',
      'modelName',
      'color',
      'material',
      'dimensionsCm',
      'attributes',
      'packaging',
      'specs',
      'purchaseDate',
      'purchasePriceCents',
      'currency',
      'warrantyUntil',
      'expiresAt',
      'status',
      'quantity',
      'unit',
    ]);
    expectShapeKeys(MoveItemRequest, ['to', 'placement']);
    expectShapeKeys(SplitItemRequest, ['splitCount']);
    expectShapeKeys(FavoriteRequest, ['isFavorite']);
    expectShapeKeys(FavoriteResponse, ['itemId', 'isFavorite', 'version']);
    expectShapeKeys(BorrowRequest, ['borrowerMemberId', 'borrowerName', 'quantity', 'dueAt', 'note']);
    expectShapeKeys(ItemHistoryEvent, ['id', 'type', 'at', 'actor', 'data']);
    expectShapeKeys(AddPhotosRequest, ['fileIds']);
    expectShapeKeys(UpdatePhotoRequest, ['sortOrder', 'isPrimary']);
    expectShapeKeys(PhotosResponse, ['photos']);
    expectShapeKeys(PatchItemModelRequest, ['modelId', 'revisionDigest', 'overrides']);
    expectShapeKeys(PhotoParams, ['id', 'photoId']);
  });
});

describe('物品域样例与边界', () => {
  it('物品详情与摘要可解析', () => {
    parseSample(ItemDTO, itemSample);
    parseSample(ItemSummaryDTO, itemSample);
    expectRejects(ItemDTO, [{ ...itemSample, status: 'pending' }]);
  });

  it('创建请求缺省值（quantity/unit/placement/photoFileIds/lots）', () => {
    expect(CreateItemRequest.parse({ name: '抽纸' })).toEqual({
      name: '抽纸',
      tagIds: [],
      quantity: 1,
      unit: '件',
      attributes: {},
      specs: [],
      placement: { inbox: true },
      photoFileIds: [],
      lots: [],
    });
  });

  it('创建/修改边界：条码长度、照片上限、状态排除 lent', () => {
    expectRejects(PatchItemRequest, [{ status: 'lent' }, { quantity: 0 }, { name: '' }]);
    parseSample(PatchItemRequest, { status: 'lost' });
    expectRejects(AddPhotosRequest, [{ fileIds: [] }, { fileIds: Array(11).fill('file') }]);
  });

  it('移动/拆分/收藏/借还边界', () => {
    parseSample(MoveItemRequest, { to: { cellKey: 'cab-1-s0:r0:c0' } });
    parseSample(MoveItemRequest, { to: { inbox: true } });
    expectRejects(MoveItemRequest, [{ to: {} }]);
    expectRejects(SplitItemRequest, [{ splitCount: 0 }, { splitCount: 1000 }]);
    parseSample(FavoriteRequest, { isFavorite: true });
    parseSample(BorrowRequest, { borrowerName: '邻居' });
    expectRejects(BorrowRequest, [{ quantity: 1 }]);
  });

  it('列表查询默认排序与边界', () => {
    const parsed = ItemsQuery.parse({});
    expect(parsed.sort).toBe('updatedAt');
    expect(parsed.limit).toBe(20);
    expectRejects(ItemsQuery, [{ sort: 'barcode' }, { limit: 101 }, { status: 'pending' }]);
  });
});

describe('物品模型引用 DTO（精确 revision，无回退）', () => {
  it('ItemModelRef 字段与精确/不可用状态', () => {
    expectShapeKeys(ItemModelRef, [
      'modelId',
      'modelName',
      'scope',
      'revisionDigest',
      'currentRevisionDigest',
      'thumbUrl',
      'manifestUrl',
      'overrides',
      'resolvedStatus',
      'unavailableReason',
    ]);
    const exact = {
      modelId: 'mdl-1',
      modelName: '陶瓷马克杯',
      scope: 'family',
      revisionDigest: `sha256:${'a'.repeat(64)}`,
      currentRevisionDigest: `sha256:${'a'.repeat(64)}`,
      thumbUrl: `/api/v1/model-assets/${'b'.repeat(64)}`,
      manifestUrl: `/api/v1/models/mdl-1/revisions/sha256:${'a'.repeat(64)}`,
      overrides: { primaryColor: '#112233' },
      resolvedStatus: 'exact',
      unavailableReason: null,
    };
    parseSample(ItemModelRef, exact);
    parseSample(ItemModelRef, {
      ...exact,
      thumbUrl: null,
      manifestUrl: null,
      resolvedStatus: 'unavailable',
      unavailableReason: 'asset_missing',
    });
    expectRejects(ItemModelRef, [
      { ...exact, revisionDigest: 'not-a-digest' },
      { ...exact, resolvedStatus: 'fallback_previous' },
      { ...exact, unavailableReason: 'unknown_reason' },
    ]);
  });

  it('PatchItemModelRequest：绑定需 modelId+revisionDigest；解绑两者同 null', () => {
    parseSample(PatchItemModelRequest, {
      modelId: 'mdl-1',
      revisionDigest: `sha256:${'a'.repeat(64)}`,
      overrides: { primaryColor: '#112233' },
    });
    parseSample(PatchItemModelRequest, { modelId: null, revisionDigest: null });
    expectRejects(PatchItemModelRequest, [
      { modelId: 'mdl-1' },
      { revisionDigest: `sha256:${'a'.repeat(64)}` },
      { modelId: 'mdl-1', revisionDigest: null },
    ]);
  });

  it('CreateItemRequest 的 model 绑定使用精确摘要', () => {
    parseSample(CreateItemRequest, { name: '抽纸' });
    parseSample(CreateItemRequest, {
      name: '抽纸',
      model: {
        modelId: 'mdl-1',
        revisionDigest: `sha256:${'a'.repeat(64)}`,
        overrides: { scale: 1.2 },
      },
    });
    expectRejects(CreateItemRequest, [
      { name: '抽纸', model: { modelId: 'mdl-1' } },
      { name: '抽纸', model: { modelId: 'mdl-1', revisionDigest: 'nope' } },
    ]);
  });

  it('ItemDTO 不再包含回退目标字段', () => {
    parseSample(ItemDTO, itemSample);
    expect(itemSample).not.toHaveProperty('modelFallback');
  });
});
describe('物品厂家/型号扩展（向后兼容）', () => {
  it('Create/Patch 接受可空的厂家与型号（≤80）', () => {
    parseSample(CreateItemRequest, { name: '抽纸' });
    parseSample(CreateItemRequest, { name: '抽纸', manufacturer: '清风', modelName: '3层100抽' });
    parseSample(CreateItemRequest, { name: '抽纸', manufacturer: null, modelName: null });
    parseSample(PatchItemRequest, { manufacturer: '维达' });
    parseSample(PatchItemRequest, { modelName: null });
    const tooLong = 'x'.repeat(81);
    expectRejects(CreateItemRequest, [{ name: '抽纸', manufacturer: tooLong }]);
    expectRejects(CreateItemRequest, [{ name: '抽纸', modelName: tooLong }]);
    expectRejects(PatchItemRequest, [{ manufacturer: tooLong }, { modelName: tooLong }]);
  });
});