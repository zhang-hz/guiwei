/**
 * 商品目录与条码 DTO（data-and-api §7.8）。
 *
 * 职责：条码解析（家庭商品 → 缓存 → 第三方 → miss 的降级结果）、商品列表、家庭商品 CRUD、
 * 商品图准备请求/响应占位、商品合并/导入导出/快照列表（P1 边界，首版管理台不渲染入口）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.8、§6.5（分页/排序）；
 * `docs/architecture/backend/inventory-and-catalog.md` §7（目录与条码规则）。
 *
 * 约束：目录不携带库存/价格/有效期；命中只做可编辑预填；第三方关闭或失败返回 200 降级
 * （`status=unavailable` + `fallback=manual`），不阻塞录入；家庭商品停用/合并需管理权限。
 */
import { z } from 'zod';

import '../zod-config.js';

import { CatalogLookupStatus, CatalogProductScope, CatalogProductStatus, CatalogScope } from '../enums.js';
import { CursorQuery, Page, Timestamp, UnitChain } from './common.js';

/** 商品目录条目（system / family / third_party_cache 同表分 scope）。 */
export const CatalogProduct = z.object({
  /** 商品 id。 */
  id: z.string(),
  /** 商品作用域。 */
  scope: CatalogProductScope,
  /** 商品名称。 */
  name: z.string(),
  /** 品牌（可空）。 */
  brand: z.string().nullable(),
  /** 生产厂家（可空；第三方目录命中时随商品返回）。 */
  manufacturer: z.string().nullable().default(null),
  /** 商品描述（可空；来自第三方目录的公共字段）。 */
  description: z.string().nullable().default(null),
  /** 分类（可空）。 */
  category: z.string().nullable(),
  /** 规格列表。 */
  specs: z.array(z.object({ label: z.string(), value: z.string() })),
  /** 建议计量链（可空）。 */
  packaging: UnitChain.nullable(),
  /** 颜色（可空）。 */
  color: z.string().nullable(),
  /** 尺寸（cm，三边；可空）。 */
  sizeCm: z.array(z.number()).length(3).nullable(),
  /** 建议初始库存（仅建议，不写入库存）。 */
  suggestedStock: z.number().nullable(),
  /** 建议放置位置（仅提示，不直接落位）。 */
  suggestedPlace: z.string().nullable(),
  /** 标签。 */
  tags: z.array(z.string()),
  /** 条码列表（一个商品可多条码）。 */
  barcodes: z.array(z.string()),
  /** 条目状态。 */
  status: CatalogProductStatus,
  /** 合并目标商品 id（`status=merged` 时非空）。 */
  mergedIntoId: z.string().nullable(),
  /** 乐观锁版本（PATCH 家庭商品的 If-Match 依据）。 */
  version: z.number().int(),
});
/** {@link CatalogProduct} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CatalogProduct = z.infer<typeof CatalogProduct>;

/** 条码解析查询参数。 */
export const ResolveQuery = z.strictObject({
  /** 规范化后的条码（8–14 位数字）。 */
  barcode: z.string().min(8).max(14),
});
/** {@link ResolveQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ResolveQuery = z.infer<typeof ResolveQuery>;

/** 条码解析响应（家庭商品 → 缓存 → 第三方 → miss；失败也返回 200 降级）。 */
export const ResolveResponse = z.object({
  /** 查询条码。 */
  barcode: z.string(),
  /** 条码制式。 */
  format: z.enum(['ean13', 'ean8', 'upca', 'upce']),
  /** 解析状态：命中 / 未收录 / 目录不可用。 */
  status: CatalogLookupStatus,
  /** 命中的商品；未命中为 null。 */
  product: CatalogProduct.nullable(),
  /** 降级出口；正常命中为 null。 */
  fallback: z.enum(['manual']).nullable(),
  /** 可解释提示（可空）。 */
  message: z.string().nullable(),
});
/** {@link ResolveResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ResolveResponse = z.infer<typeof ResolveResponse>;

/** 商品图准备请求（只读永久缓存；不触发第三方外呼）。 */
export const BarcodePrepareRequest = z.strictObject({
  /** 规范化后的条码（8–14 位数字）。 */
  barcode: z.string().min(8).max(14),
});
/** {@link BarcodePrepareRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BarcodePrepareRequest = z.infer<typeof BarcodePrepareRequest>;

/** 商品图准备响应（无图时为 null 与可读 warning，不阻塞物品创建）。 */
export const BarcodePrepareResponse = z.object({
  /** 查询条码。 */
  barcode: z.string(),
  /** 已归档的商品图文件 id；无图时为 null。 */
  imageFileId: z.string().nullable(),
  /** 图片像素宽度；无图时为 null。 */
  width: z.number().int().positive().nullable(),
  /** 图片像素高度；无图时为 null。 */
  height: z.number().int().positive().nullable(),
  /** 无图原因提示（不是稳定错误码，不阻塞创建）。 */
  warning: z.string().nullable(),
});
/** {@link BarcodePrepareResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BarcodePrepareResponse = z.infer<typeof BarcodePrepareResponse>;

/** 商品列表查询参数（游标分页 + 作用域/关键词筛选）。 */
export const CatalogProductsQuery = z.strictObject({
  ...CursorQuery.shape,
  /** 按作用域筛选。 */
  scope: CatalogProductScope.optional(),
  /** 关键词（≤100 字符）。 */
  q: z.string().trim().max(100).optional(),
});
/** {@link CatalogProductsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CatalogProductsQuery = z.infer<typeof CatalogProductsQuery>;

/** 商品列表响应（游标分页）。 */
export const CatalogProductListResponse = Page(CatalogProduct);
/** {@link CatalogProductListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CatalogProductListResponse = z.infer<typeof CatalogProductListResponse>;

/** 单个商品响应。 */
export const CatalogProductResponse = z.object({
  /** 商品。 */
  product: CatalogProduct,
});
/** {@link CatalogProductResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CatalogProductResponse = z.infer<typeof CatalogProductResponse>;

/** 家庭商品创建/写入请求（编辑权限；目录不携带库存/价格）。 */
export const FamilyProductRequest = z.strictObject({
  /** 条码（8–14 位数字，可空）。 */
  barcode: z.string().min(8).max(14).nullable().optional(),
  /** 商品名称（1–80 字符）。 */
  name: z.string().trim().min(1).max(80),
  /** 品牌（≤80 字符，可空）。 */
  brand: z.string().max(80).nullable().optional(),
  /** 生产厂家（≤80 字符，可空）。 */
  manufacturer: z.string().max(80).nullable().optional(),
  /** 商品描述（≤2000 字符，可空）。 */
  description: z.string().max(2000).nullable().optional(),
  /** 分类（≤80 字符，可空）。 */
  category: z.string().max(80).nullable().optional(),
  /** 规格列表。 */
  specs: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
  /** 建议计量链（可空）。 */
  packaging: UnitChain.nullable().optional(),
  /** 颜色（≤20 字符，可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 尺寸（cm，三边，可空）。 */
  sizeCm: z.array(z.number()).length(3).nullable().optional(),
  /** 建议初始库存。 */
  suggestedStock: z.number().nullable().optional(),
  /** 建议放置位置（≤80 字符，可空）。 */
  suggestedPlace: z.string().max(80).nullable().optional(),
  /** 标签（≤20）。 */
  tags: z.array(z.string()).max(20).default([]),
});
/** {@link FamilyProductRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FamilyProductRequest = z.infer<typeof FamilyProductRequest>;

/** PATCH 家庭商品请求（`If-Match` 必填；字段同写入请求但全部可选）。 */
export const FamilyProductPatchRequest = FamilyProductRequest.partial();
/** {@link FamilyProductPatchRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FamilyProductPatchRequest = z.infer<typeof FamilyProductPatchRequest>;

/** 商品 id 路径参数。 */
export const ProductIdParams = z.strictObject({
  /** 商品 id。 */
  id: z.string(),
});
/** {@link ProductIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ProductIdParams = z.infer<typeof ProductIdParams>;

/** 商品合并请求（P1 边界；仅同 scope=family，迁移条码映射并写审计）。 */
export const MergeProductsRequest = z.strictObject({
  /** 合并目标商品 id。 */
  intoId: z.string(),
});
/** {@link MergeProductsRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type MergeProductsRequest = z.infer<typeof MergeProductsRequest>;

/** 商品目录批量导入请求（P1 边界；文件暂存后校验，先 dry-run 差异报告）。 */
export const CatalogImportRequest = z.strictObject({
  /** 已上传的导入文件 id（CSV/JSON）。 */
  fileId: z.string(),
  /** 是否仅预检（dry-run）。 */
  dryRun: z.boolean().default(true),
});
/** {@link CatalogImportRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CatalogImportRequest = z.infer<typeof CatalogImportRequest>;

/** 导入结果（P1 边界；同步 ≤500 行返回计数，超过则返回任务 id）。 */
export const JobOrCountResponse = z.object({
  /** 异步任务 id；同步导入时为 null。 */
  jobId: z.string().nullable(),
  /** 同步导入处理的行数；异步时为 null。 */
  count: z.number().int().nullable(),
});
/** {@link JobOrCountResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type JobOrCountResponse = z.infer<typeof JobOrCountResponse>;

/** 目录快照列表条目（P1 边界）。 */
export const SnapshotSummary = z.object({
  /** 快照 id。 */
  id: z.string(),
  /** 作用域。 */
  scope: CatalogScope,
  /** 快照版本（单调递增）。 */
  version: z.number().int(),
  /** 条目数量。 */
  entryCount: z.number().int(),
  /** 清单内容哈希（客户端校验用）。 */
  manifestHash: z.string(),
  /** 发布时间（UTC）。 */
  publishedAt: Timestamp,
});
/** {@link SnapshotSummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SnapshotSummary = z.infer<typeof SnapshotSummary>;

/** 目录快照列表响应（P1 边界）。 */
export const SnapshotListResponse = z.object({
  /** 快照条目。 */
  items: z.array(SnapshotSummary),
});
/** {@link SnapshotListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SnapshotListResponse = z.infer<typeof SnapshotListResponse>;
