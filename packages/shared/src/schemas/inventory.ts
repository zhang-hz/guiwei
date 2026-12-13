/**
 * 库存与批次 DTO（data-and-api §7.7）。
 *
 * 职责：库存读取、取用/补货/盘点原子操作、流水、阈值、批次 CRUD 与 FEFO 建议；
 * `remaining` 是唯一可扣减口径，所有数量为整数并以 `inventory.unit` 计。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.7（库存端点）、§7.17（幂等与 If-Match 必填）、
 * `docs/architecture/backend/inventory-and-catalog.md` §4（不变量）、§5（操作语义）、§5.5（FEFO）。
 *
 * 约束：库存写入必须 `Idempotency-Key` + `If-Match`；超量取用返回 409 `STOCK_INSUFFICIENT`（不截断）；
 * 有批次行时 `remaining = Σ lot.quantity`；`PATCH lot quantity=0` 语义为删除批次并写 `adjust` 流水；
 * 库存型物品禁止直接改 `items.quantity`。
 */
import { z } from 'zod';

import '../zod-config.js';

import { StockAction } from '../enums.js';
import { CursorQuery, Timestamp } from './common.js';
import { InventoryDTO, ItemDTO, LotDTO } from './items.js';

/** 库存流水（只追加；跨批次多条共享同一 `requestId`）。 */
export const StockLog = z.object({
  /** 流水 id。 */
  id: z.string(),
  /** 动作：入库 / 出库 / 盘点调整。 */
  action: StockAction,
  /** 带符号数量：out 为负、in 为正、adjust 为差值。 */
  amount: z.number(),
  /** 备注（可空；结构化原因前缀如 repack/void_lot/init_lot）。 */
  note: z.string().nullable(),
  /** 请求 id（跨批次共享；幂等重放依据）。 */
  requestId: z.string(),
  /** 操作成员（系统任务为 null）。 */
  byMember: z.object({ id: z.string(), displayName: z.string() }).nullable(),
  /** 发生时间（UTC）。 */
  at: Timestamp,
});
/** {@link StockLog} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StockLog = z.infer<typeof StockLog>;

/** 库存读取响应。 */
export const InventoryResponse = z.object({
  /** 库存记录。 */
  inventory: InventoryDTO,
});
/** {@link InventoryResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InventoryResponse = z.infer<typeof InventoryResponse>;

/** 库存原子操作响应（物品 + 库存 + 本次流水 + 低库存派生 + 新版本）。 */
export const StockMutationResponse = z.object({
  /** 更新后的物品（`quantity` 与 `remaining` 同步派生）。 */
  item: ItemDTO,
  /** 更新后的库存。 */
  inventory: InventoryDTO,
  /** 本次产生的流水。 */
  log: StockLog,
  /** 操作后是否低库存（派生）。 */
  lowStock: z.boolean(),
  /** 新版本号。 */
  version: z.number().int(),
});
/** {@link StockMutationResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StockMutationResponse = z.infer<typeof StockMutationResponse>;

/** 库存流水列表响应（游标分页）。 */
export const InventoryLogsResponse = z.object({
  /** 流水条目（时间倒序）。 */
  items: z.array(StockLog),
  /** 下一页游标；null 表示没有更多。 */
  nextCursor: z.string().nullable(),
  /** 是否还有更多。 */
  hasMore: z.boolean(),
});
/** {@link InventoryLogsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InventoryLogsResponse = z.infer<typeof InventoryLogsResponse>;

/** 库存流水查询参数（游标分页）。 */
export const InventoryLogsQuery = CursorQuery;
/** {@link InventoryLogsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InventoryLogsQuery = z.infer<typeof InventoryLogsQuery>;

/** 取用请求（`If-Match` + 幂等键必填；有批次时按 FEFO 自动分配）。 */
export const StockTakeRequest = z.strictObject({
  /** 取用数量（正整数）。 */
  amount: z.number().int().min(1).max(999999),
  /** 备注（≤500 字符，可空）。 */
  note: z.string().max(500).nullable().optional(),
});
/** {@link StockTakeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StockTakeRequest = z.infer<typeof StockTakeRequest>;

/** 补货请求（同时增加 `total` 与 `remaining`；可指定批次）。 */
export const StockRestockRequest = z.strictObject({
  /** 补货数量（正整数）。 */
  amount: z.number().int().min(1).max(999999),
  /** 批次号（可空；启用批次时给出则并入/新建批次）。 */
  batchNo: z.string().max(80).nullable().optional(),
  /** 到期自然日（可空）。 */
  expiresAt: z.string().nullable().optional(),
  /** 备注（≤500 字符，可空）。 */
  note: z.string().max(500).nullable().optional(),
});
/** {@link StockRestockRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StockRestockRequest = z.infer<typeof StockRestockRequest>;

/** 盘点请求（差额写 adjust 流水；批次不能转负）。 */
export const StockAdjustRequest = z.strictObject({
  /** 调整后的剩余量（整数 ≥0）。 */
  remaining: z.number().int().min(0).max(999999),
  /** 原因（必填，1–500 字符）。 */
  note: z.string().min(1).max(500),
  /** 按批次的调整明细（≤100 条；用于把批次归零删除或拆分调整）。 */
  lotCounts: z
    .array(z.object({ lotId: z.string(), quantity: z.number().int().min(0) }))
    .max(100)
    .optional(),
});
/** {@link StockAdjustRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StockAdjustRequest = z.infer<typeof StockAdjustRequest>;

/** 修改库存阈值请求（只影响派生提醒）。 */
export const PatchInventoryRequest = z.strictObject({
  /** 低库存阈值覆盖（≥0，可空表示回到派生值）。 */
  lowThreshold: z.number().int().min(0).max(999999).nullable(),
});
/** {@link PatchInventoryRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchInventoryRequest = z.infer<typeof PatchInventoryRequest>;

/** 创建批次请求（幂等键必填；所有物品可填批次，ADR-140）。 */
export const CreateLotRequest = z.strictObject({
  /** 批次号（可空）。 */
  batchNo: z.string().max(80).nullable().optional(),
  /** 到期自然日（可空）。 */
  expiresAt: z.string().nullable().optional(),
  /** 批次数量（正整数）。 */
  quantity: z.number().int().min(1).max(999999),
  /** 备注（≤500 字符，可空）。 */
  note: z.string().max(500).nullable().optional(),
});
/** {@link CreateLotRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateLotRequest = z.infer<typeof CreateLotRequest>;

/** 修改批次请求（`quantity=0` 等价于删除该批次并写 adjust 流水）。 */
export const PatchLotRequest = z.strictObject({
  /** 批次号（可空）。 */
  batchNo: z.string().max(80).nullable().optional(),
  /** 到期自然日（可空）。 */
  expiresAt: z.string().nullable().optional(),
  /** 批次数量（0 = 删除批次；正整数 = 调整）。 */
  quantity: z.number().int().min(0).max(999999).optional(),
  /** 备注（≤500 字符，可空）。 */
  note: z.string().max(500).nullable().optional(),
});
/** {@link PatchLotRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchLotRequest = z.infer<typeof PatchLotRequest>;

/** 批次列表响应。 */
export const LotListResponse = z.object({
  /** 批次条目（按到期日 NULLS LAST 排序）。 */
  lots: z.array(LotDTO),
});
/** {@link LotListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LotListResponse = z.infer<typeof LotListResponse>;

/** 批次路径参数（物品 id + 批次 id）。 */
export const LotParams = z.strictObject({
  /** 物品 id。 */
  id: z.string(),
  /** 批次 id。 */
  lotId: z.string(),
});
/** {@link LotParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LotParams = z.infer<typeof LotParams>;

/** FEFO 建议查询参数（`amount` 为本次取用数量）。 */
export const FefoQuery = z.strictObject({
  /** 计划取用数量（正整数）。 */
  amount: z.coerce.number().int().min(1).max(999999),
});
/** {@link FefoQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FefoQuery = z.infer<typeof FefoQuery>;

/** FEFO 建议响应（仅建议，以事务结果为准）。 */
export const FefoSuggestionResponse = z.object({
  /** 建议的批次分配明细。 */
  suggestions: z.array(
    z.object({
      /** 批次 id。 */
      lotId: z.string(),
      /** 批次号（可空）。 */
      batchNo: z.string().nullable(),
      /** 到期自然日（可空）。 */
      expiresAt: z.string().nullable(),
      /** 该批次当前数量。 */
      quantity: z.number(),
      /** 本次将从该批次扣减的数量。 */
      amount: z.number(),
    }),
  ),
});
/** {@link FefoSuggestionResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FefoSuggestionResponse = z.infer<typeof FefoSuggestionResponse>;

/** 拆包请求（P1 边界保留：单位下切 + 整数换算 + adjust 流水）。 */
export const RepackRequest = z.strictObject({
  /** 源计量层。 */
  from: z.enum(['outer', 'inner', 'base']),
  /** 目标计量层（必须低于或等于源层，服务端校验）。 */
  to: z.enum(['outer', 'inner', 'base']),
  /** 拆包数量（正整数）。 */
  count: z.number().int().min(1).max(999999),
});
/** {@link RepackRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RepackRequest = z.infer<typeof RepackRequest>;
