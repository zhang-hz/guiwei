/**
 * 商品目录域契约测试（data-and-api §7.8）。
 *
 * 覆盖：目录条目/解析/家庭商品/快照字段对照与边界、降级响应形状。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.8；inventory-and-catalog §7。
 */
import { describe, expect, it } from 'vitest';

import {
  BarcodePrepareRequest,
  BarcodePrepareResponse,
  CatalogProduct,
  CatalogProductListResponse,
  CatalogProductResponse,
  CatalogProductsQuery,
  CatalogImportRequest,
  FamilyProductPatchRequest,
  FamilyProductRequest,
  JobOrCountResponse,
  MergeProductsRequest,
  ProductIdParams,
  ResolveQuery,
  ResolveResponse,
  SnapshotListResponse,
} from './catalog.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法商品样例。 */
const productSample = {
  id: 'prod-1',
  scope: 'family' as const,
  name: '抽纸 3 层',
  brand: '维达',
  manufacturer: '维达纸业（中国）有限公司',
  description: '3 层加厚抽纸',
  category: 'paper',
  specs: [{ label: '层数', value: '3 层' }],
  packaging: null,
  color: null,
  sizeCm: [30, 12, 24],
  suggestedStock: 24,
  suggestedPlace: '客厅',
  tags: ['消耗品'],
  barcodes: ['6901234567892'],
  status: 'active' as const,
  mergedIntoId: null,
  version: 1,
};

describe('商品目录字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(CatalogProduct, [
      'id',
      'scope',
      'name',
      'brand',
      'manufacturer',
      'description',
      'category',
      'specs',
      'packaging',
      'color',
      'sizeCm',
      'suggestedStock',
      'suggestedPlace',
      'tags',
      'barcodes',
      'status',
      'mergedIntoId',
      'version',
    ]);
    expectShapeKeys(ResolveQuery, ['barcode']);
    expectShapeKeys(ResolveResponse, ['barcode', 'format', 'status', 'product', 'fallback', 'message']);
    expectShapeKeys(BarcodePrepareRequest, ['barcode']);
    expectShapeKeys(BarcodePrepareResponse, [
      'barcode',
      'imageFileId',
      'width',
      'height',
      'warning',
    ]);
    expectShapeKeys(FamilyProductRequest, [
      'barcode',
      'name',
      'brand',
      'manufacturer',
      'description',
      'category',
      'specs',
      'packaging',
      'color',
      'sizeCm',
      'suggestedStock',
      'suggestedPlace',
      'tags',
    ]);
    expectShapeKeys(FamilyProductPatchRequest, [
      'barcode',
      'name',
      'brand',
      'manufacturer',
      'description',
      'category',
      'specs',
      'packaging',
      'color',
      'sizeCm',
      'suggestedStock',
      'suggestedPlace',
      'tags',
    ]);
    expectShapeKeys(JobOrCountResponse, ['jobId', 'count']);
    expectShapeKeys(SnapshotListResponse, ['items']);
    expectShapeKeys(MergeProductsRequest, ['intoId']);
    expectShapeKeys(ProductIdParams, ['id']);
  });
});

describe('商品目录样例与边界', () => {
  it('商品与解析响应可解析（含降级）', () => {
    parseSample(CatalogProduct, productSample);
    parseSample(CatalogProductResponse, { product: productSample });
    parseSample(CatalogProductListResponse, { items: [productSample], nextCursor: null, hasMore: false });
    parseSample(ResolveResponse, {
      barcode: '6901234567892',
      format: 'ean13',
      status: 'hit',
      product: productSample,
      fallback: null,
      message: null,
    });
    parseSample(ResolveResponse, {
      barcode: '0000000000000',
      format: 'ean13',
      status: 'unavailable',
      product: null,
      fallback: 'manual',
      message: '第三方目录不可用',
    });
    expectRejects(ResolveResponse, [{ status: 'hit' }]);
  });

  it('解析查询与家庭商品边界', () => {
    parseSample(ResolveQuery, { barcode: '6901234567892' });
    expectRejects(ResolveQuery, [{ barcode: '1234567' }, { barcode: '1'.repeat(15) }]);
    expectRejects(FamilyProductRequest, [{ name: '' }, { name: '抽纸', barcode: '123' }]);
    parseSample(FamilyProductRequest, { name: '抽纸' });
    parseSample(FamilyProductRequest, {
      name: '抽纸',
      manufacturer: '维达纸业（中国）有限公司',
      description: '3 层加厚抽纸',
    });
    expectRejects(FamilyProductRequest, [{ name: '抽纸', description: 'x'.repeat(2001) }]);
  });

  it('商品图准备请求/响应：无图为 null 且 warning 可读', () => {
    parseSample(BarcodePrepareRequest, { barcode: '6901234567892' });
    expectRejects(BarcodePrepareRequest, [{ barcode: '123' }]);
    parseSample(BarcodePrepareResponse, {
      barcode: '6901234567892',
      imageFileId: 'file-1',
      width: 800,
      height: 600,
      warning: null,
    });
    parseSample(BarcodePrepareResponse, {
      barcode: '6901234567892',
      imageFileId: null,
      width: null,
      height: null,
      warning: '商品图已过期',
    });
  });

  it('目录查询、导入与快照响应', () => {
    const query = CatalogProductsQuery.parse({});
    expect(query.limit).toBe(20);
    expectRejects(CatalogProductsQuery, [{ limit: 101 }, { scope: 'private' }]);
    parseSample(CatalogImportRequest, { fileId: 'file-1' });
    parseSample(JobOrCountResponse, { jobId: 'job-1', count: null });
    parseSample(SnapshotListResponse, {
      items: [
        {
          id: 'snap-1',
          scope: 'system',
          version: 3,
          entryCount: 512,
          manifestHash: 'abc123',
          publishedAt: '2026-11-08T09:00:00Z',
        },
      ],
    });
  });
});
