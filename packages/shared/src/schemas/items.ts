/**
 * 物品、照片、历史与模型绑定 DTO（data-and-api §7.6）。
 *
 * 职责：物品 CRUD、位置移动、集合拆分、状态、照片、历史投影、成员级收藏与模型覆盖参数；
 * 位置、状态、集合与库存字段相互正交——PATCH 不负责位置/照片/库存/批次。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.6（物品端点）、§6.5（排序/筛选白名单）、
 * §7.17（幂等与 If-Match）；ADR-145（收藏按成员）、ADR-140（批次对所有物品开放）。
 *
 * 约束：一个物品最多一个有效位置（格位或容器二选一），无有效祖先时由服务端派生「待归位」；
 * `lent` 状态只能由借出接口写入；库存型物品禁止直接改 `quantity`（422 `QUANTITY_MANAGED_BY_INVENTORY`）；
 * 每物品照片含主图合计 ≤10（超出 422 `PHOTO_LIMIT_EXCEEDED`）。
 */
import { z } from 'zod';

import '../zod-config.js';

import { ItemStatus, ModelResolveStatus } from '../enums.js';
import { ModelAssetDigest } from './model-library.js';
import {
  BooleanQuery,
  Capacity,
  CursorQuery,
  Page,
  SORT_WHITELISTS,
  Timestamp,
  UnitChain,
} from './common.js';

/** 物品照片（含内容寻址 URL；`sortOrder=0` 为主图）。 */
export const ItemPhoto = z.object({
  /** 照片 id。 */
  id: z.string(),
  /** 文件 id（内容寻址）。 */
  fileId: z.string(),
  /** 排序键（0 = 主图）。 */
  sortOrder: z.number().int(),
  /** 是否主图。 */
  isPrimary: z.boolean(),
  /** 原图/展示图 URL（同源鉴权）。 */
  url: z.string(),
  /** 缩略图 URL（400w）。 */
  thumbUrl: z.string(),
  /** 图片宽度（像素，可空）。 */
  width: z.number().int().nullable(),
  /** 图片高度（像素，可空）。 */
  height: z.number().int().nullable(),
});
/** {@link ItemPhoto} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemPhoto = z.infer<typeof ItemPhoto>;

/** 模型覆盖参数（不影响模型文档本身，只影响该物品的渲染）。 */
export const ModelOverrides = z.object({
  /** 主色覆盖（≤20 字符）。 */
  primaryColor: z.string().max(20).optional(),
  /** 缩放（0.6–1.7）。 */
  scale: z.number().min(0.6).max(1.7).optional(),
  /** 绕 Y 轴朝向（0–360 度）。 */
  rotationY: z.number().min(0).max(360).optional(),
  /** 模型参数覆盖（数值/字符串/布尔）。 */
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
});
/** {@link ModelOverrides} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ModelOverrides = z.infer<typeof ModelOverrides>;

/** 模型绑定不可用原因（稳定分类；`resolvedStatus='unavailable'` 时给出）。 */
export const ItemModelUnavailableReason = z.enum([
  'model_missing',
  'model_hidden',
  'revision_missing',
  'legacy_revision_unresolved',
  'runtime_profile_mismatch',
  'asset_missing',
]);
/** {@link ItemModelUnavailableReason} 的 TypeScript 类型。 */
export type ItemModelUnavailableReason = z.infer<typeof ItemModelUnavailableReason>;

/**
 * 物品绑定的模型引用与解析状态（精确 revision；无回退、无占位）。
 *
 * 端点引用：`GET /items/:id`、`GET /items`、`GET /cabinets/:id/scene` 的 `model` 字段。
 * 约束：`manifestUrl` 指向该精确 revision 的不可变 manifest，不随模型新 revision 漂移；
 * `revisionDigest` 是绑定身份（旧绑定经迁移桥过渡）；内容不可用时 `resolvedStatus='unavailable'`
 * 并给出稳定 `unavailableReason`，服务端不回退其他 revision、占位或其它模型。
 */
export const ItemModelRef = z.object({
  /** 绑定模型 id（`models.id`）。 */
  modelId: z.string(),
  /** 模型名；模型缺失/不可见时为 null（不泄露其他家庭信息）。 */
  modelName: z.string().max(80).nullable(),
  /** 模型作用域；模型缺失时为 null。 */
  scope: z.enum(['system', 'family']).nullable(),
  /** 绑定 revision 内容摘要（`sha256:`；旧绑定无法解析时为 null）。 */
  revisionDigest: ModelAssetDigest.nullable(),
  /** 模型当前发布 revision 摘要；无当前指针为 null。 */
  currentRevisionDigest: ModelAssetDigest.nullable(),
  /** 缩略图内容地址（hero 预览；不可用为 null）。 */
  thumbUrl: z.string().nullable(),
  /** 精确 revision manifest 地址（不可变；摘要未知时为 null）。 */
  manifestUrl: z.string().nullable(),
  /** 覆盖参数（颜色/缩放/朝向/参数）。 */
  overrides: ModelOverrides,
  /** 解析状态：精确可用 / 不可用。 */
  resolvedStatus: ModelResolveStatus,
  /** 不可用原因；可用为 null。 */
  unavailableReason: ItemModelUnavailableReason.nullable(),
});
/** {@link ItemModelRef} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemModelRef = z.infer<typeof ItemModelRef>;

/** 库存展示 DTO（`remaining` 唯一可扣减口径）。 */
export const InventoryDTO = z.object({
  /** 物品 id。 */
  itemId: z.string(),
  /** 累计入账量（历史基准）。 */
  total: z.number(),
  /** 当前剩余量（整数，库存计量单位）。 */
  remaining: z.number(),
  /** 库存计量单位（必须是计量链中的一层）。 */
  unit: z.string(),
  /** 物品级低库存阈值覆盖（可空）。 */
  lowThreshold: z.number().nullable(),
  /** 生效的低库存阈值（派生）。 */
  effectiveThreshold: z.number(),
  /** 是否低库存（派生）。 */
  low: z.boolean(),
  /** 乐观锁版本。 */
  version: z.number().int(),
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link InventoryDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InventoryDTO = z.infer<typeof InventoryDTO>;

/** 批次 DTO（数量恒为正；归零即删除批次行）。 */
export const LotDTO = z.object({
  /** 批次 id。 */
  id: z.string(),
  /** 批次号（可空）。 */
  batchNo: z.string().nullable(),
  /** 到期自然日（`YYYY-MM-DD`，家庭时区；可空）。 */
  expiresAt: z.string().nullable(),
  /** 批次剩余数量（正整数，库存单位）。 */
  quantity: z.number(),
  /** 备注（可空）。 */
  note: z.string().nullable(),
  /** 乐观锁版本。 */
  version: z.number().int(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link LotDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LotDTO = z.infer<typeof LotDTO>;

/** 物品标签。 */
export const ItemTag = z.object({
  /** 标签 id。 */
  id: z.string(),
  /** 标签名称。 */
  name: z.string(),
  /** 标签颜色（可空）。 */
  color: z.string().nullable(),
});
/** {@link ItemTag} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemTag = z.infer<typeof ItemTag>;

/** 物品规格条目（label/value）。 */
export const ItemSpec = z.object({
  /** 规格名称（≤40 字符）。 */
  label: z.string().max(40),
  /** 规格值（≤200 字符）。 */
  value: z.string().max(200),
});
/** {@link ItemSpec} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemSpec = z.infer<typeof ItemSpec>;

/**
 * 物品当前借出状态（详情投影；只读派生）。
 *
 * 端点引用：`GET /items/:id` 的 `ItemDTO.activeBorrow`。
 * 语义：`item.status='lent'` 时返回该物品唯一未归还的 `borrow_records`；否则为 null。
 * `overdue` 由服务端按当前时间与 `dueAt` 派生，客户端不自行计算，避免时区口径分叉。
 */
export const ItemActiveBorrow = z.object({
  /** 借出记录 id。 */
  id: z.string(),
  /** 家庭内借出成员 id（外部借出人时为 null）。 */
  borrowerMemberId: z.string().nullable(),
  /** 借出人展示名（家庭成员取展示名；外部借出人取登记姓名）。 */
  borrowerName: z.string(),
  /** 借出数量（正整数）。 */
  quantity: z.number(),
  /** 借出时间（UTC）。 */
  outAt: Timestamp,
  /** 约定归还时间（UTC，可空）。 */
  dueAt: Timestamp.nullable(),
  /** 是否已逾期（`dueAt` 非空且早于服务端当前时间）。 */
  overdue: z.boolean(),
});
/** {@link ItemActiveBorrow} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemActiveBorrow = z.infer<typeof ItemActiveBorrow>;

/** 物品详情 DTO（位置、状态、照片、库存、批次与模型绑定）。 */
export const ItemDTO = z.object({
  /** 物品 id。 */
  id: z.string(),
  /** 所属柜体 id（位置上下文；可空）。 */
  cabinetId: z.string().nullable(),
  /** 所属房间 id（位置上下文；可空）。 */
  roomId: z.string().nullable(),
  /** 直接所在格位 key（容器内物品为 null）。 */
  cellKey: z.string().nullable(),
  /** 所在容器 id（不在容器内为 null）。 */
  containerId: z.string().nullable(),
  /** 物品名称。 */
  name: z.string(),
  /** 描述（可空）。 */
  description: z.string().nullable(),
  /** 分类 id（可空）。 */
  categoryId: z.string().nullable(),
  /** 分类路径文案（如「厨房 / 清洁」）。 */
  categoryPath: z.string().nullable(),
  /** 标签列表。 */
  tags: z.array(ItemTag),
  /** 集合件数（正整数）。 */
  quantity: z.number(),
  /** 计量单位。 */
  unit: z.string(),
  /** 物品状态。 */
  status: ItemStatus,
  /** 品牌（可空）。 */
  brand: z.string().nullable(),
  /** 条码（可空）。 */
  barcode: z.string().nullable(),
  /** 厂家（≤80 字符，可空；旧响应可省略，客户端按 null 处理）。 */
  manufacturer: z.string().max(80).nullable().optional(),
  /** 型号（≤80 字符，可空；旧响应可省略，客户端按 null 处理）。 */
  modelName: z.string().max(80).nullable().optional(),
  /** 颜色（可空）。 */
  color: z.string().nullable(),
  /** 材质（可空）。 */
  material: z.string().nullable(),
  /** 尺寸（cm，可空）。 */
  dimensionsCm: z.object({ w: z.number(), h: z.number(), d: z.number() }).nullable(),
  /** 扩展属性 JSONB（可空字段集合）。 */
  attributes: z.record(z.string(), z.unknown()),
  /** 计量链（可空）。 */
  packaging: UnitChain.nullable(),
  /** 规格列表。 */
  specs: z.array(ItemSpec),
  /** 购买日期（自然日，可空）。 */
  purchaseDate: z.string().nullable(),
  /** 购买价格（分，可空）。 */
  purchasePriceCents: z.number().int().nullable(),
  /** 币种（可空）。 */
  currency: z.string().nullable(),
  /** 保修截止自然日（可空）。 */
  warrantyUntil: z.string().nullable(),
  /** 非库存型物品有效期（库存型以批次为准，可空）。 */
  expiresAt: z.string().nullable(),
  /** 模型绑定与解析状态（无模型为 null）。 */
  model: ItemModelRef.nullable(),
  /** 照片列表（主图在前）。 */
  photos: z.array(ItemPhoto),
  /** 当前成员是否收藏（成员级，ADR-145）。 */
  isFavorite: z.boolean(),
  /** 当前借出状态（未借出/非详情投影为 null；详情投影必下发）。 */
  activeBorrow: ItemActiveBorrow.nullable().optional(),
  /** 库存记录（非库存型物品为 null）。 */
  inventory: InventoryDTO.nullable(),
  /** 批次列表（所有物品可填）。 */
  lots: z.array(LotDTO),
  /** 最近使用时间（UTC，可空）。 */
  lastUsedAt: Timestamp.nullable(),
  /** 最近位置变更时间（UTC，可空）。 */
  lastMovedAt: Timestamp.nullable(),
  /** 拆分来源物品 id（可空）。 */
  splitFromItemId: z.string().nullable(),
  /** 软删时间（回收站）；未删除为 null。 */
  deletedAt: Timestamp.nullable(),
  /** 回收站计划清理时间（可空）。 */
  purgeAt: Timestamp.nullable(),
  /** 删除者（可空）。 */
  deletedBy: z.object({ id: z.string(), displayName: z.string() }).nullable(),
  /** 乐观锁版本。 */
  version: z.number().int(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link ItemDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemDTO = z.infer<typeof ItemDTO>;

/** 物品摘要 DTO（列表/卡片消费；不含描述、历史与部分长字段）。 */
export const ItemSummaryDTO = ItemDTO.pick({
  id: true,
  name: true,
  categoryPath: true,
  quantity: true,
  unit: true,
  status: true,
  cellKey: true,
  containerId: true,
  photos: true,
  model: true,
  isFavorite: true,
  inventory: true,
  deletedAt: true,
  purgeAt: true,
  deletedBy: true,
  version: true,
  updatedAt: true,
});
/** {@link ItemSummaryDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemSummaryDTO = z.infer<typeof ItemSummaryDTO>;

/** 物品列表查询参数（游标分页 + 状态/位置/分类/标签/收藏/风险/待归位/回收站筛选）。 */
export const ItemsQuery = z.strictObject({
  ...CursorQuery.shape,
  /** 按状态筛选。 */
  status: ItemStatus.optional(),
  /** 按房间筛选。 */
  roomId: z.string().optional(),
  /** 按柜体筛选。 */
  cabinetId: z.string().optional(),
  /** 按容器筛选。 */
  containerId: z.string().optional(),
  /** 按格位筛选。 */
  cellKey: z.string().optional(),
  /** 按分类筛选（兼容旧契约：uuid 按 id，其余按分类名或「父 / 子」路径文本）。 */
  category: z.string().optional(),
  /** 按分类 id 筛选（uuid，精确）。 */
  categoryId: z.string().uuid().optional(),
  /** 按标签筛选（标签名文本，精确匹配）。 */
  tag: z.string().optional(),
  /** 按标签 id 筛选（uuid，精确）。 */
  tagId: z.string().uuid().optional(),
  /** 只看收藏（成员级）。 */
  favorite: BooleanQuery.optional(),
  /** 只看低库存（库存风险读模型口径；无库存语义的物品不计入）。 */
  low: BooleanQuery.optional(),
  /** 只看临期/已过期（批次或物品到期日；家庭设置 `expiringWarnDays` 口径）。 */
  expiring: BooleanQuery.optional(),
  /** 只看当前借出中（存在未归还借出记录）。 */
  borrowed: BooleanQuery.optional(),
  /** 只看待归位（与 `trash` 互斥）。 */
  inbox: BooleanQuery.optional(),
  /** 只看回收站（需管理角色）。 */
  trash: BooleanQuery.optional(),
  /** 关键词（≤200 字符，轻量筛选；复杂检索走 /search）。 */
  q: z.string().trim().max(200).optional(),
  /** 排序字段（默认 updatedAt 倒序，白名单见 §6.5）。 */
  sort: z.enum(SORT_WHITELISTS.items).default('updatedAt'),
});
/** {@link ItemsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemsQuery = z.infer<typeof ItemsQuery>;

/** 物品列表响应（游标分页）。 */
export const ItemListResponse = Page(ItemSummaryDTO);
/** {@link ItemListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemListResponse = z.infer<typeof ItemListResponse>;

/** 单个物品响应。 */
export const ItemResponse = z.object({
  /** 物品详情。 */
  item: ItemDTO,
});
/** {@link ItemResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemResponse = z.infer<typeof ItemResponse>;

/**
 * 软删物品响应（ADR-155 ⑤）：软删递增 version 并在响应中返回，前端/测试据此断言。
 *
 * 端点引用：DELETE /items/:id。
 */
export const ItemDeleteResponse = z.object({
  /** 固定成功标记。 */
  ok: z.literal(true),
  /** 软删后的新版本号（递增）。 */
  version: z.number().int(),
  /** 软删时间（UTC）。 */
  deletedAt: Timestamp,
});
/** {@link ItemDeleteResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemDeleteResponse = z.infer<typeof ItemDeleteResponse>;

/** 创建物品请求（幂等键必填；`placement` 缺省为待归位）。 */
export const CreateItemRequest = z.strictObject({
  /** 物品名称（1–80 字符）。 */
  name: z.string().trim().min(1).max(80),
  /** 描述（≤2000 字符，可空）。 */
  description: z.string().max(2000).nullable().optional(),
  /** 分类 id（可空）。 */
  categoryId: z.string().nullable().optional(),
  /** 标签 id 列表（≤20）。 */
  tagIds: z.array(z.string()).max(20).default([]),
  /** 集合件数（1–9999，默认 1）。 */
  quantity: z.number().int().min(1).max(9999).default(1),
  /** 计量单位（默认「件」）。 */
  unit: z.string().min(1).max(10).default('件'),
  /** 品牌（可空）。 */
  brand: z.string().max(80).nullable().optional(),
  /** 条码（≤14 字符，可空）。 */
  barcode: z.string().max(14).nullable().optional(),
  /** 厂家（≤80 字符，可空）。 */
  manufacturer: z.string().max(80).nullable().optional(),
  /** 型号（≤80 字符，可空）。 */
  modelName: z.string().max(80).nullable().optional(),
  /** 颜色（可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 材质（可空）。 */
  material: z.string().max(40).nullable().optional(),
  /** 尺寸（cm，可空）。 */
  dimensionsCm: z
    .object({ w: z.number().min(0).max(1000), h: z.number().min(0).max(1000), d: z.number().min(0).max(1000) })
    .nullable()
    .optional(),
  /** 扩展属性。 */
  attributes: z.record(z.string(), z.unknown()).default({}),
  /** 计量链（可空）。 */
  packaging: UnitChain.nullable().optional(),
  /** 规格列表（≤20）。 */
  specs: z.array(ItemSpec).max(20).default([]),
  /** 购买日期（可空）。 */
  purchaseDate: z.string().nullable().optional(),
  /** 购买价格（分，可空）。 */
  purchasePriceCents: z.number().int().nonnegative().nullable().optional(),
  /** 币种（≤3 字符，可空）。 */
  currency: z.string().max(3).nullable().optional(),
  /** 保修截止自然日（可空）。 */
  warrantyUntil: z.string().nullable().optional(),
  /** 非库存型物品有效期（可空）。 */
  expiresAt: z.string().nullable().optional(),
  /**
   * 创建时绑定模型（可空）。
   *
   * `revisionDigest` 必须为该模型当前发布 revision（见 `PATCH /items/:id/model` 规则）；
   * 服务端在同一事务内校验并写入绑定，失败整体回滚。
   */
  model: z
    .object({
      /** 模型 id。 */
      modelId: z.string(),
      /** 精确 revision 内容摘要（`sha256:`）。 */
      revisionDigest: ModelAssetDigest,
      /** 覆盖参数。 */
      overrides: ModelOverrides.optional(),
    })
    .nullable()
    .optional(),
  /** 初始位置（默认待归位）。 */
  placement: z
    .union([
      z.object({ cellKey: z.string() }),
      z.object({ containerId: z.string() }),
      z.object({ inbox: z.literal(true) }),
    ])
    .default({ inbox: true }),
  /** 照片文件 id 列表（≤10，第一张为主图）。 */
  photoFileIds: z.array(z.string()).max(10).default([]),
  /** 初始库存（可空，可同时给批次）。 */
  inventory: z
    .object({
      /** 累计入账量。 */
      total: z.number().int().min(0),
      /** 计量单位。 */
      unit: z.string().min(1).max(10),
      /** 低库存阈值覆盖（可空）。 */
      lowThreshold: z.number().int().min(0).nullable().optional(),
    })
    .nullable()
    .optional(),
  /** 初始批次（≤50，数量以外字段可空）。 */
  lots: z.array(LotDTO.omit({ id: true, version: true, createdAt: true, updatedAt: true })).max(50).default([]),
  /** 拆分来源物品 id（可空）。 */
  splitFromItemId: z.string().nullable().optional(),
});
/** {@link CreateItemRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateItemRequest = z.infer<typeof CreateItemRequest>;

/** PATCH 物品请求（`If-Match` 必填；不含位置/照片/库存/批次）。 */
export const PatchItemRequest = z.strictObject({
  /** 名称（可选）。 */
  name: z.string().trim().min(1).max(80).optional(),
  /** 描述（可空）。 */
  description: z.string().max(2000).nullable().optional(),
  /** 分类 id（可空）。 */
  categoryId: z.string().nullable().optional(),
  /** 标签 id 列表（≤20）。 */
  tagIds: z.array(z.string()).max(20).optional(),
  /** 品牌（可空）。 */
  brand: z.string().max(80).nullable().optional(),
  /** 条码（可空）。 */
  barcode: z.string().max(14).nullable().optional(),
  /** 厂家（≤80 字符，可空）。 */
  manufacturer: z.string().max(80).nullable().optional(),
  /** 型号（≤80 字符，可空）。 */
  modelName: z.string().max(80).nullable().optional(),
  /** 颜色（可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 材质（可空）。 */
  material: z.string().max(40).nullable().optional(),
  /** 尺寸（cm，可空）。 */
  dimensionsCm: z
    .object({ w: z.number().min(0).max(1000), h: z.number().min(0).max(1000), d: z.number().min(0).max(1000) })
    .nullable()
    .optional(),
  /** 扩展属性（整体替换）。 */
  attributes: z.record(z.string(), z.unknown()).optional(),
  /** 计量链（可空）。 */
  packaging: UnitChain.nullable().optional(),
  /** 规格列表（≤20）。 */
  specs: z.array(ItemSpec).max(20).optional(),
  /** 购买日期（可空）。 */
  purchaseDate: z.string().nullable().optional(),
  /** 购买价格（分，可空）。 */
  purchasePriceCents: z.number().int().nonnegative().nullable().optional(),
  /** 币种（可空）。 */
  currency: z.string().max(3).nullable().optional(),
  /** 保修截止自然日（可空）。 */
  warrantyUntil: z.string().nullable().optional(),
  /** 非库存型物品有效期（可空）。 */
  expiresAt: z.string().nullable().optional(),
  /** 状态（不含 lent；lent 只能由借出接口写入）。 */
  status: z.enum(['stored', 'lost', 'discarded', 'donated', 'wishlist']).optional(),
  /** 集合件数（仅无库存语义物品可改）。 */
  quantity: z.number().int().min(1).max(9999).optional(),
  /** 计量单位（1–10 字符；有库存记录的物品不可改，单位由库存维护）。 */
  unit: z.string().trim().min(1).max(10).optional(),
});
/** {@link PatchItemRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchItemRequest = z.infer<typeof PatchItemRequest>;

/** 移动物品请求（`If-Match` + `Idempotency-Key` 必填；`{to:{inbox:true}}` 清空位置进入待归位）。 */
export const MoveItemRequest = z.strictObject({
  /** 目标位置：格位 / 容器 / 待归位。 */
  to: z.union([
    z.object({ cellKey: z.string() }),
    z.object({ containerId: z.string() }),
    z.object({ inbox: z.literal(true) }),
  ]),
  /** 目标为格位时的叠放坐标（可选）。 */
  placement: z
    .object({
      /** 层号。 */
      layer: z.number().int().min(0),
      /** 同层列序。 */
      column: z.number().int().min(0),
      /** 占位单位（1–4）。 */
      units: z.number().int().min(1).max(4),
    })
    .optional(),
});
/** {@link MoveItemRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type MoveItemRequest = z.infer<typeof MoveItemRequest>;

/** 移动物品响应（含原位置与容量展示值）。 */
export const ItemMoveResponse = z.object({
  /** 移动后的物品。 */
  item: ItemDTO,
  /** 原位置（用于撤销提示与历史）。 */
  from: z.object({
    /** 原柜体 id（可空）。 */
    cabinetId: z.string().nullable(),
    /** 原格位 key（可空）。 */
    cellKey: z.string().nullable(),
    /** 原容器 id（可空）。 */
    containerId: z.string().nullable(),
  }),
  /** 目标容量展示值（仅展示，不构成限制）。 */
  capacity: Capacity.nullable(),
  /** 新版本号。 */
  version: z.number().int(),
});
/** {@link ItemMoveResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemMoveResponse = z.infer<typeof ItemMoveResponse>;

/** 集合拆分请求（幂等键必填；库存型物品不可拆分）。 */
export const SplitItemRequest = z.strictObject({
  /** 拆出数量（1–999）。 */
  splitCount: z.number().int().min(1).max(999),
});
/** {@link SplitItemRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SplitItemRequest = z.infer<typeof SplitItemRequest>;

/** 集合拆分响应（原记录保留 1 件与历史/照片，其余生成新记录）。 */
export const SplitItemResponse = z.object({
  /** 拆分后的原物品。 */
  sourceItem: ItemDTO,
  /** 新生成的独立物品。 */
  newItems: z.array(ItemDTO),
});
/** {@link SplitItemResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SplitItemResponse = z.infer<typeof SplitItemResponse>;

/** 收藏/取消收藏请求（成员级个人动作，viewer 也可收藏）。 */
export const FavoriteRequest = z.strictObject({
  /** 目标收藏状态。 */
  isFavorite: z.boolean(),
});
/** {@link FavoriteRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FavoriteRequest = z.infer<typeof FavoriteRequest>;

/** 收藏响应。 */
export const FavoriteResponse = z.object({
  /** 物品 id。 */
  itemId: z.string(),
  /** 当前收藏状态。 */
  isFavorite: z.boolean(),
  /** 物品新版本号。 */
  version: z.number().int(),
});
/** {@link FavoriteResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FavoriteResponse = z.infer<typeof FavoriteResponse>;

/** 借出请求（P1 边界保留：端点/service 保留，首版 Web 不渲染入口）。 */
export const BorrowRequest = z
  .strictObject({
    /** 家庭内借出成员 id（可空）。 */
    borrowerMemberId: z.string().nullable().optional(),
    /** 家庭外借出人姓名（可空；与成员二选一）。 */
    borrowerName: z.string().trim().max(40).nullable().optional(),
    /** 借出数量（正整数，可空）。 */
    quantity: z.number().int().min(1).optional(),
    /** 约定归还时间（UTC，可空）。 */
    dueAt: Timestamp.nullable().optional(),
    /** 备注（≤500 字符，可空）。 */
    note: z.string().max(500).nullable().optional(),
  })
  .refine((value) => Boolean(value.borrowerMemberId ?? value.borrowerName), {
    message: '借出人或外部借出人必须提供一个',
  });
/** {@link BorrowRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BorrowRequest = z.infer<typeof BorrowRequest>;

/** 借出记录摘要。 */
export const BorrowRecordSummary = z.object({
  /** 借出记录 id。 */
  id: z.string(),
  /** 借出时间（UTC）。 */
  outAt: Timestamp,
  /** 约定归还时间（UTC，可空）。 */
  dueAt: Timestamp.nullable(),
  /** 家庭内借出成员 id（可空）。 */
  borrowerMemberId: z.string().nullable(),
  /** 家庭外借出人姓名（可空）。 */
  borrowerName: z.string().nullable(),
});
/** {@link BorrowRecordSummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BorrowRecordSummary = z.infer<typeof BorrowRecordSummary>;

/** 借出响应（物品状态置 lent，位置不变）。 */
export const BorrowResponse = z.object({
  /** 借出后的物品。 */
  item: ItemDTO,
  /** 借出记录摘要。 */
  borrowRecord: BorrowRecordSummary,
});
/** {@link BorrowResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BorrowResponse = z.infer<typeof BorrowResponse>;

/** 归还请求（P1 边界保留）。 */
export const ReturnRequest = z.strictObject({
  /** 备注（≤500 字符，可空）。 */
  note: z.string().max(500).nullable().optional(),
});
/** {@link ReturnRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReturnRequest = z.infer<typeof ReturnRequest>;

/** 归还响应（状态回到 stored）。 */
export const ReturnResponse = BorrowResponse;
/** {@link ReturnResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReturnResponse = z.infer<typeof ReturnResponse>;

/** 借还记录筛选状态：未归还/已逾期/已归还/全部。 */
export const BorrowRecordStatusFilter = z.enum(['active', 'overdue', 'returned', 'all']);
/** {@link BorrowRecordStatusFilter} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BorrowRecordStatusFilter = z.infer<typeof BorrowRecordStatusFilter>;

/** 借还记录列表查询（游标分页；`overdue` 由服务端按当前时间派生）。 */
export const BorrowRecordsQuery = z.strictObject({
  ...CursorQuery.shape,
  /** 状态筛选（默认 active = 当前未归还，含逾期；overdue 仅已逾期）。 */
  status: BorrowRecordStatusFilter.default('active'),
});
/** {@link BorrowRecordsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BorrowRecordsQuery = z.infer<typeof BorrowRecordsQuery>;

/** 借还记录列表条目（含物品摘要与借出人展示名）。 */
export const BorrowRecordDTO = z.object({
  /** 借出记录 id。 */
  id: z.string(),
  /** 物品 id。 */
  itemId: z.string(),
  /** 物品名称。 */
  itemName: z.string(),
  /** 物品主图缩略图 URL（无照片为 null）。 */
  itemThumbUrl: z.string().nullable(),
  /** 家庭内借出成员 id（外部借出人时为 null）。 */
  borrowerMemberId: z.string().nullable(),
  /** 借出人展示名（家庭成员取展示名；外部借出人取登记姓名）。 */
  borrowerName: z.string(),
  /** 借出数量（正整数）。 */
  quantity: z.number(),
  /** 借出时间（UTC）。 */
  outAt: Timestamp,
  /** 约定归还时间（UTC，可空）。 */
  dueAt: Timestamp.nullable(),
  /** 实际归还时间（UTC；未归还为 null）。 */
  returnedAt: Timestamp.nullable(),
  /** 备注（可空）。 */
  note: z.string().nullable(),
  /** 是否已逾期（未归还且 `dueAt` 早于服务端当前时间；已归还记录恒为 false）。 */
  overdue: z.boolean(),
  /** 乐观锁版本。 */
  version: z.number().int(),
});
/** {@link BorrowRecordDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BorrowRecordDTO = z.infer<typeof BorrowRecordDTO>;

/** 借还记录列表响应（游标分页）。 */
export const BorrowRecordsResponse = Page(BorrowRecordDTO);
/** {@link BorrowRecordsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BorrowRecordsResponse = z.infer<typeof BorrowRecordsResponse>;

/** 物品历史事件类型（投影来源：item_events + item_moves + stock_logs + borrow_records）。 */
export const ItemHistoryEventType = z.enum([
  'created',
  'moved',
  'status_changed',
  'lent',
  'returned',
  'split',
  'model_changed',
  'inventory_changed',
  'lot_changed',
]);
/** {@link ItemHistoryEventType} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemHistoryEventType = z.infer<typeof ItemHistoryEventType>;

/** 物品历史事件（只读投影；保留期随物品生命周期 ≥1 年）。 */
export const ItemHistoryEvent = z.object({
  /** 事件 id。 */
  id: z.string(),
  /** 事件类型。 */
  type: ItemHistoryEventType,
  /** 发生时间（UTC）。 */
  at: Timestamp,
  /** 操作成员（系统事件为 null）。 */
  actor: z.object({ memberId: z.string(), displayName: z.string() }).nullable(),
  /** 事件数据（按类型不同）。 */
  data: z.record(z.string(), z.unknown()),
});
/** {@link ItemHistoryEvent} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemHistoryEvent = z.infer<typeof ItemHistoryEvent>;

/** 物品历史查询参数（游标分页）。 */
export const HistoryQuery = CursorQuery;
/** {@link HistoryQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type HistoryQuery = z.infer<typeof HistoryQuery>;

/** 物品历史响应（游标分页）。 */
export const HistoryResponse = z.object({
  /** 事件列表（时间倒序）。 */
  items: z.array(ItemHistoryEvent),
  /** 下一页游标；null 表示没有更多。 */
  nextCursor: z.string().nullable(),
  /** 是否还有更多。 */
  hasMore: z.boolean(),
});
/** {@link HistoryResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type HistoryResponse = z.infer<typeof HistoryResponse>;

/** 添加照片请求（单次 ≤10，服务端校验含主图总量 ≤10）。 */
export const AddPhotosRequest = z.strictObject({
  /** 文件 id 列表（1–10）。 */
  fileIds: z.array(z.string()).min(1).max(10),
});
/** {@link AddPhotosRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AddPhotosRequest = z.infer<typeof AddPhotosRequest>;

/** 更新照片请求（手动置主图会整体重排）。 */
export const UpdatePhotoRequest = z.strictObject({
  /** 新排序键（可选）。 */
  sortOrder: z.number().int().min(0).optional(),
  /** 是否设为主图（可选）。 */
  isPrimary: z.boolean().optional(),
});
/** {@link UpdatePhotoRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type UpdatePhotoRequest = z.infer<typeof UpdatePhotoRequest>;

/** 照片列表响应（删除主图后服务端提升最小 sortOrder 为主图）。 */
export const PhotosResponse = z.object({
  /** 照片列表（主图在前）。 */
  photos: z.array(ItemPhoto),
});
/** {@link PhotosResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PhotosResponse = z.infer<typeof PhotosResponse>;

/** 物品 id 路径参数。 */
export const ItemIdParams = z.strictObject({
  /** 物品 id。 */
  id: z.string(),
});
/** {@link ItemIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ItemIdParams = z.infer<typeof ItemIdParams>;

/** 照片路径参数。 */
export const PhotoParams = z.strictObject({
  /** 物品 id。 */
  id: z.string(),
  /** 照片 id。 */
  photoId: z.string(),
});
/** {@link PhotoParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PhotoParams = z.infer<typeof PhotoParams>;

/**
 * 绑定/替换/清除物品模型请求（`If-Match` 必填）。
 *
 * - 绑定/换绑：`modelId` 与 `revisionDigest` 均非空，`revisionDigest` 必须是该模型当前发布
 *   revision（或物品已绑定的 revision，重复提交幂等）；
 * - 解绑：`modelId` 与 `revisionDigest` 均为 null；保留物品本身与实例覆盖值。
 *
 * 设计无独立解绑端点，清除绑定通过本 PATCH 的空绑定表达（不新增资源）。
 */
export const PatchItemModelRequest = z
  .strictObject({
    /** 目标模型 id；解绑时为 null。 */
    modelId: z.string().nullable(),
    /** 目标 revision 内容摘要（`sha256:`）；解绑时为 null。 */
    revisionDigest: ModelAssetDigest.nullable(),
    /** 覆盖参数（缺省保留原值）。 */
    overrides: ModelOverrides.optional(),
  })
  .refine(
    (value) => (value.modelId === null) === (value.revisionDigest === null),
    { message: 'modelId 与 revisionDigest 必须同时提供或同时为 null' },
  );
/** {@link PatchItemModelRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchItemModelRequest = z.infer<typeof PatchItemModelRequest>;
