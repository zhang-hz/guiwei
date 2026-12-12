/**
 * 管理台库存风险读模型：低库存/临期聚合的消费端口与 ItemSummaryDTO 适配。
 *
 * 职责：
 * - 消费 inventory 模块的只读读模型 `InventoryRiskReader`（内部用共享 `stockState`/`deriveItemExpiry`
 *   与家庭设置阈值计算；管理台不重复口径、不查库存表）；
 * - 提供 `createAdminInventorySummaryPort`：把风险 id 列表与物品服务组合成 `ItemSummaryDTO[]`，
 *   供 `/admin/stats`（Top20）与 `/admin/items?filter=low|expiring`（分页 offset 游标）使用。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16（管理台统计/筛选）、
 * §7.6（物品摘要 DTO）、§5.1（家庭库存阈值设置）；`docs/architecture/backend/inventory-and-catalog.md` §6。
 *
 * 约束：只读；不跨模块 SQL（风险口径由 inventory 读模型实现，物品摘要由 items service 提供）；
 * 读模型缺省时管理台保持空占位（显式，不伪造数据）。
 *
 * 维护归属：管理与运维。
 */
import type { ItemSummaryDTO } from '@guiwei/shared';

import type { ItemScope, ItemService } from '../items/service.js';
import { invalidAdminCursor } from './errors.js';
import type {
  InventoryRiskKind,
  InventoryRiskReader,
} from '../inventory/risk-reader.js';

/** 风险筛选类型（管理台仅暴露低库存与临期；过期由提醒扫描消费）。 */
export type AdminInventoryRiskFilter = InventoryRiskKind;

/** 管理台概览（风险计数 + Top 列表）。 */
export interface AdminInventoryOverview {
  readonly counts: { readonly lowStock: number; readonly expiring: number };
  readonly lowStock: readonly ItemSummaryDTO[];
  readonly expiring: readonly ItemSummaryDTO[];
}

/** 管理台风险筛选分页结果。 */
export interface AdminInventoryRiskPage {
  readonly items: readonly ItemSummaryDTO[];
  readonly total: number;
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/** 管理台库存风险摘要端口（admin service 消费）。 */
export interface AdminInventorySummaryPort {
  /**
   * 管理台概览（统计卡 Top20）。
   *
   * @param scope 家庭作用域。
   * @returns 计数与 Top 列表。
   */
  overview(scope: ItemScope): Promise<AdminInventoryOverview>;
  /**
   * 风险筛选分页（`/admin/items?filter=low|expiring`）。
   *
   * @param scope 家庭作用域。
   * @param filter 风险类型。
   * @param limit 每页条数。
   * @param cursor offset 游标（可空）。
   * @returns 分页结果。
   */
  page(
    scope: ItemScope,
    filter: AdminInventoryRiskFilter,
    limit: number,
    cursor: string | undefined,
  ): Promise<AdminInventoryRiskPage>;
}

/** 概览 Top 列表上限（契约 `max(20)`）。 */
const OVERVIEW_LIMIT = 20;

/** 风险筛选游标（offset 编码；管理台筛选为展示型分页）。 */
interface RiskCursor {
  readonly k: AdminInventoryRiskFilter;
  readonly o: number;
}

/** 编码风险游标。 */
function encodeRiskCursor(cursor: RiskCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** 解码风险游标；非法返回 null。 */
function decodeRiskCursor(raw: string | undefined, filter: AdminInventoryRiskFilter): number | null {
  if (raw === undefined) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      k?: unknown;
      o?: unknown;
    };
    if (parsed.k !== filter || typeof parsed.o !== 'number' || !Number.isInteger(parsed.o) || parsed.o < 0) {
      return null;
    }
    return parsed.o;
  } catch {
    return null;
  }
}

/**
 * 从物品完整 DTO 中取共享 `ItemSummaryDTO` 字段（列表/统计卡消费）。
 *
 * @param item 物品完整 DTO（items service 输出）。
 * @returns 摘要 DTO。
 */
export function toItemSummary(item: Record<string, unknown>): ItemSummaryDTO {
  return {
    id: String(item['id']),
    name: String(item['name']),
    categoryPath: (item['categoryPath'] as string | null | undefined) ?? null,
    quantity: Number(item['quantity'] ?? 0),
    unit: String(item['unit'] ?? '件'),
    status: String(item['status'] ?? 'stored') as ItemSummaryDTO['status'],
    cellKey: (item['cellKey'] as string | null | undefined) ?? null,
    containerId: (item['containerId'] as string | null | undefined) ?? null,
    photos: (item['photos'] as ItemSummaryDTO['photos'] | undefined) ?? [],
    model: (item['model'] as ItemSummaryDTO['model'] | undefined) ?? null,
    isFavorite: item['isFavorite'] === true,
    inventory: (item['inventory'] as ItemSummaryDTO['inventory'] | undefined) ?? null,
    deletedAt: (item['deletedAt'] as string | null | undefined) ?? null,
    purgeAt: (item['purgeAt'] as string | null | undefined) ?? null,
    deletedBy: (item['deletedBy'] as ItemSummaryDTO['deletedBy'] | undefined) ?? null,
    version: Number(item['version'] ?? 1),
    updatedAt: String(item['updatedAt'] ?? new Date(0).toISOString()),
  };
}

/** 管理台库存风险摘要端口构造选项。 */
export interface CreateAdminInventorySummaryPortOptions {
  /** 库存风险只读读模型（inventory 模块提供，共享 stockState 口径）。 */
  readonly risk: InventoryRiskReader;
  /** 物品服务（唯一 ItemSummaryDTO 来源）。 */
  readonly items: ItemService;
}

/**
 * 创建管理台库存风险摘要端口。
 *
 * @param options 库存风险只读端口与物品服务。
 * @returns 摘要端口。
 */
export function createAdminInventorySummaryPort(
  options: CreateAdminInventorySummaryPortOptions,
): AdminInventorySummaryPort {
  const { risk, items } = options;

  /** 批量取物品摘要（保持输入顺序；单条缺失跳过）。 */
  const loadSummaries = async (
    scope: ItemScope,
    ids: readonly string[],
  ): Promise<ItemSummaryDTO[]> => {
    const summaries: ItemSummaryDTO[] = [];
    for (const id of ids) {
      try {
        const detail = (await items.get(scope, id)) as { item?: Record<string, unknown> };
        if (detail.item !== undefined) {
          summaries.push(toItemSummary(detail.item));
        }
      } catch {
        // 风险 id 对应物品在读取窗口内被删除：跳过该条（计数由端口 total 保证一致）。
      }
    }
    return summaries;
  };

  return {
    async overview(scope: ItemScope): Promise<AdminInventoryOverview> {
      const [counts, low, expiring] = await Promise.all([
        risk.getFamilyRiskCounts(scope.familyId),
        risk.listRiskItemIds(scope.familyId, 'low', { limit: OVERVIEW_LIMIT, offset: 0 }),
        risk.listRiskItemIds(scope.familyId, 'expiring', { limit: OVERVIEW_LIMIT, offset: 0 }),
      ]);
      const [lowStock, expiringItems] = await Promise.all([
        loadSummaries(scope, low.itemIds),
        loadSummaries(scope, expiring.itemIds),
      ]);
      return {
        counts: { lowStock: counts.lowStock, expiring: counts.expiring },
        lowStock,
        expiring: expiringItems,
      };
    },

    async page(
      scope: ItemScope,
      filter: AdminInventoryRiskFilter,
      limit: number,
      cursor: string | undefined,
    ): Promise<AdminInventoryRiskPage> {
      const offset = decodeRiskCursor(cursor, filter);
      if (offset === null) {
        // 非法游标与统一分页错误码一致（400 INVALID_CURSOR），不静默重放首页。
        throw invalidAdminCursor();
      }
      const result = await risk.listRiskItemIds(scope.familyId, filter, { limit, offset });
      const items = await loadSummaries(scope, result.itemIds);
      const nextOffset = offset + items.length;
      const hasMore = nextOffset < result.total;
      return {
        items,
        total: result.total,
        nextCursor: hasMore ? encodeRiskCursor({ k: filter, o: nextOffset }) : null,
        hasMore,
      };
    },
  };
}
