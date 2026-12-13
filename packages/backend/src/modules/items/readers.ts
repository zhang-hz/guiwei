import type { Queryable } from './repository.js';
import {
  getFamilyInventorySettings,
  getItemExpiries,
} from './repository.js';

/**
 * 库存下游只读端口的 items 实现（BIM-4）：物品级到期日与家庭库存设置。
 *
 * 职责：为 inventory `createInventoryRiskReader` 提供 `ItemExpiryReader` 与
 * `InventorySettingsReader` 的默认实现，供 home/notify/admin 组合根用 `uow.pool` 装配；
 * 只读 items/families 的共享字段，不参与库存写路径。
 *
 * 权威文档：`data-and-api.md` §7.15/§7.16；`inventory-and-catalog.md` §4、§6。
 */

/** 物品级到期日端口实现。 */
export interface ItemExpiryReader {
  getExpiries(familyId: string, itemIds: readonly string[]): Promise<Map<string, string | null>>;
}

/** 家庭库存设置端口实现。 */
export interface FamilyInventorySettingsReader {
  getSettings(familyId: string): Promise<{
    lowRatio: number;
    expiringWarnDays: number;
    timezone: string | null;
  }>;
}

/**
 * 创建物品级到期日读取器（items 表 `expires_at`）。
 *
 * @param options 数据库只读执行器（`uow.pool`）。
 * @returns 批量到期日端口。
 */
export function createItemExpiryReader(options: { db: Queryable }): ItemExpiryReader {
  return {
    getExpiries(familyId, itemIds) {
      return getItemExpiries(options.db, familyId, itemIds);
    },
  };
}

/**
 * 创建家庭库存设置读取器（`families.settings.inventory` + `timezone`，缺省 25%/30 天）。
 *
 * @param options 数据库只读执行器（`uow.pool`）。
 * @returns 设置端口。
 */
export function createFamilyInventorySettingsReader(options: {
  db: Queryable;
}): FamilyInventorySettingsReader {
  return {
    getSettings(familyId) {
      return getFamilyInventorySettings(options.db, familyId);
    },
  };
}
