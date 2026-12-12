/**
 * 库存与批次域（inventory）后端模块：库存原子操作、批次、FEFO、流水与阈值。
 *
 * 职责：暴露 `InventoryService`（取用/补货/盘点/阈值/流水/拆零 P1）与 `LotService`
 * （批次 CRUD/FEFO 建议）、领域错误与物品端口；库存写入只经原子处理器（行锁+版本+同事务流水）。
 *
 * 边界：不直读写 items 表（经 `InventoryItemPort` 由 items 模块实现，BIM-4）；批次数量变更写 adjust 流水。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.7、§3.2；
 * `docs/architecture/backend/inventory-and-catalog.md` §4–§5.5。
 */
export {
  InventoryService,
  ensureInventoryRow,
  lotsRemaining,
  type InventoryServiceOptions,
  type StockMutationResult,
} from './inventory-service.js';
export { LotService, assertLotQuantity, type LotListResult, type LotServiceOptions } from './lot-service.js';
export {
  applyInitialStock,
  INITIAL_STOCK_AUDIT_ACTION,
  INITIAL_STOCK_LOG_NOTE,
  type InitialStockInput,
  type InitialStockInventoryInput,
  type InitialStockLotInput,
} from './initial-stock.js';
export {
  createInventoryRiskReader,
  type InventoryItemRiskState,
  type InventoryRiskCounts,
  type InventoryRiskItemIds,
  type InventoryRiskKind,
  type InventoryRiskListOptions,
  type InventoryRiskReader,
  type InventoryRiskReaderOptions,
  type InventorySettingsReader,
  type ItemExpiryReader as ItemExpiryPort,
} from './risk-reader.js';
export {
  inventoryDto,
  lotDto,
  stockLogDto,
  InventoryDomainError,
  inventoryNotEnabled,
  inventoryNotFound,
  lotStateInvalid,
  stockConflict,
  stockInsufficient,
  unitChainInvalid,
  type InventoryItemPort,
  type InventoryItemSnapshot,
  type InventoryMeta,
  type InventoryRow,
  type InventoryScope,
  type LotRow,
  type Queryable,
  type StockLogRow,
} from './types.js';
