/**
 * 首页库存风险端口适配器：把 inventory 模块的只读读模型映射为首页聚合端口。
 *
 * 职责：首页 `counts.lowStock/expiring` 与 notify/admin 共用同一 `InventoryRiskReader` 口径
 * （共享 `stockState`/`deriveItemExpiry` + 家庭设置阈值），避免各端分叉。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.15（首页口径）；
 * `docs/architecture/backend/inventory-and-catalog.md` §6。
 *
 * 约束：只读；不跨模块 SQL（读模型由 inventory 模块提供）。
 *
 * 维护归属：首页聚合。
 */
import type { InventoryRiskReader } from '../inventory/risk-reader.js';
import type { HomeInventoryPort } from './home-service.js';

/**
 * 创建首页库存风险端口。
 *
 * @param risk inventory 模块提供的只读读模型。
 * @returns 首页库存风险端口。
 */
export function createHomeInventoryPort(risk: InventoryRiskReader): HomeInventoryPort {
  return {
    async counts(familyId: string): Promise<{ readonly lowStock: number; readonly expiring: number }> {
      const counts = await risk.getFamilyRiskCounts(familyId);
      return { lowStock: counts.lowStock, expiring: counts.expiring };
    },
  };
}
