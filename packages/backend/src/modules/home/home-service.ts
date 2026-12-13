import type { HomeSummaryResponse, Notification } from '@guiwei/shared';

import type { Config } from '../../config.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { ItemService } from '../items/service.js';
import type { ContainerService } from '../spaces/container-service.js';
import type { SpaceService } from '../spaces/space-service.js';

/**
 * 首页聚合服务（data-and-api §7.15）。
 *
 * 职责：按家庭作用域一次性并行聚合房间/柜体/物品/待归位计数、最近物品（位置路径与缩略图
 * 由 items 检索投影服务端组装）与 AI 用量摘要；空家庭返回全零。
 *
 * 边界：
 * - 只调用既有模块 service（spaces/containers/items），不写跨模块 SQL；
 * - `lowStock`/`expiring` 经可选库存风险端口注入（组合根由 inventory 读模型适配）；未注入时返回 0 占位；
 * - `reminders`/`notifications.unreadCount` 由可选通知端口注入（notify 模块实现）；未注入时保持空数组/0，
 *   不破坏既有调用方与测试；
 * - AI 用量统计待 AI 用量表落地，当前 `usedThisMonth/quota` 为 0，`enabled` 反映部署配置。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.15；
 * `docs/architecture/backend/inventory-and-catalog.md` §6；backend.md §4.3。
 */

/** 首页作用域（成员；child 无 AI）。 */
export interface HomeScope {
  readonly familyId: string;
  readonly userId: string;
  readonly memberId: string;
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
}

/**
 * 首页通知汇总端口：由 notify 模块实现（未读提醒卡与未读数）。
 *
 * @remarks 输出形状严格对应 `HomeSummaryResponse.reminders`（≤5）与 `notifications.unreadCount`；
 * 首页不直接读 `notifications` 表，跨模块只经该端口（BIM-4）。
 */
export interface HomeNotifySummaryPort {
  /**
   * 读取首页通知汇总。
   *
   * @param scope 家庭/成员/用户作用域。
   * @returns 未读提醒卡（≤5）与未读总数。
   */
  summary(scope: {
    readonly familyId: string;
    readonly memberId: string;
    readonly userId: string;
  }): Promise<{ readonly reminders: readonly Notification[]; readonly unreadCount: number }>;
}

/**
 * 首页库存风险端口：由 inventory 模块/组合根实现（与 notify/admin 共用同一只读口径）。
 *
 * @remarks 计数来自共享 `stockState` + 家庭设置（`inventory.lowRatio`/`expiringWarnDays` + 家庭时区），
 * 首页不直接读库存/批次表，跨模块只经该端口（BIM-4）；未注入时保持 0 占位。
 */
export interface HomeInventoryPort {
  /**
   * 读取家庭库存风险计数。
   *
   * @param familyId 家庭 id。
   * @returns 低库存与临期物品数（口径由实现方保证与共享派生一致）。
   */
  counts(familyId: string): Promise<{ readonly lowStock: number; readonly expiring: number }>;
}

/** 首页聚合服务选项。 */
export interface HomeServiceOptions {
  /** 事务边界（并行只读聚合）。 */
  readonly uow: UnitOfWork;
  /** 部署配置（AI 开关）。 */
  readonly config: Config;
  /** 空间服务（房间/柜体）。 */
  readonly spaces: SpaceService;
  /** 容器服务（待归位容器数）。 */
  readonly containers: ContainerService;
  /** 物品服务（计数/最近物品/检索投影）。 */
  readonly items: ItemService;
  /** 通知汇总端口（notify 模块实现；省略时保持空占位）。 */
  readonly notifySummary?: HomeNotifySummaryPort;
  /** 库存风险端口（inventory 模块/组合根实现；省略时 lowStock/expiring 为 0 占位）。 */
  readonly inventory?: HomeInventoryPort;
}

/** 最近物品上限（契约 ≤8）。 */
const RECENT_LIMIT = 8;

/** 首页聚合服务。 */
export class HomeService {
  private readonly config: Config;
  private readonly spaces: SpaceService;
  private readonly containers: ContainerService;
  private readonly items: ItemService;
  private readonly notifySummary: HomeNotifySummaryPort | undefined;
  private readonly inventory: HomeInventoryPort | undefined;

  /**
   * @param options 配置、事务边界与模块 service。
   */
  constructor(options: HomeServiceOptions) {
    this.config = options.config;
    this.spaces = options.spaces;
    this.containers = options.containers;
    this.items = options.items;
    this.notifySummary = options.notifySummary;
    this.inventory = options.inventory;
  }

  /**
   * 读取首页聚合。
   *
   * @param scope 家庭作用域。
   * @returns 契约 `HomeSummaryResponse`。
   */
  async summary(scope: HomeScope): Promise<HomeSummaryResponse> {
    const familyScope = scope as never;
    const [rooms, cabinets, itemsCount, inboxItems, inboxContainers, recent, notify, inventory] =
      await Promise.all([
        this.spaces.listRooms(familyScope),
        this.spaces.listCabinets(familyScope, {}),
        this.items.countItems(scope, {}),
        this.items.countItems(scope, { inbox: true }),
        this.containers.list(familyScope, { inbox: true, trash: false }),
        this.items.list(scope, { sort: 'updatedAt' }, undefined, RECENT_LIMIT),
        this.notifySummary === undefined
          ? Promise.resolve(null)
          : this.notifySummary.summary({
              familyId: scope.familyId,
              memberId: scope.memberId,
              userId: scope.userId,
            }),
        this.inventory === undefined
          ? Promise.resolve(null)
          : this.inventory.counts(scope.familyId),
      ]);

    const recentRows = (recent['items'] as Array<Record<string, unknown>>).slice(0, RECENT_LIMIT);
    const projections = await this.items.getSearchProjections(
      scope,
      recentRows.map((row) => String(row['id'])),
    );
    const recentItems = recentRows.map((row, index) => {
      const projection = projections[index] ?? null;
      return {
        id: String(row['id']),
        name: String(row['name']),
        thumbUrl: projection?.thumbUrl ?? null,
        locationText: projection?.location.pathText ?? '待归位',
        addedAt: String(row['updatedAt']),
      };
    });

    return {
      recentItems,
      counts: {
        rooms: (rooms['items'] as unknown[]).length,
        cabinets: (cabinets['items'] as unknown[]).length,
        items: itemsCount,
        inboxItems,
        inboxContainers: (inboxContainers['items'] as unknown[]).length,
        lowStock: inventory === null ? 0 : inventory.lowStock,
        expiring: inventory === null ? 0 : inventory.expiring,
      },
      reminders: notify === null ? [] : [...notify.reminders],
      notifications: { unreadCount: notify === null ? 0 : notify.unreadCount },
      ai: {
        enabled: this.config.ai.enabled,
        memberAvailable: this.config.ai.enabled && scope.role !== 'child',
        // TODO(ai-usage)：本月用量/配额待用量表落地。
        usedThisMonth: 0,
        quota: 0,
      },
    };
  }
}
