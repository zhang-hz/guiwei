/**
 * 总览视图的纯逻辑：KPI 派生、分布条、模型/存储摘要与跨视图深链。
 *
 * 边界：所有计数与分布都来自 `GET /admin/stats`（与首页提醒同口径），客户端不做二次聚合；
 * 分布条只做「相对最大值的宽度 + 占全量比例」的展示换算，不改变服务端计数。
 * 跨视图跳转统一构造带筛选参数的路径，保证从总览进入列表时上下文不丢失。
 */
import type { AdminStatsResponse } from "@guiwei/shared";

import type { IconName } from "../../../lib/icons";
import { formatBytes, formatDateTime, formatRatio } from "../../../features/admin/model";

/** KPI 色调（样式表消费，不写具体颜色）。 */
export type OverviewKpiTone = "accent" | "ok" | "info" | "warn" | "danger" | "muted";

/** KPI 卡。 */
export interface OverviewKpi {
  id: string;
  label: string;
  value: number;
  unit: string;
  hint: string;
  icon: IconName;
  tone: OverviewKpiTone;
  /** 点击跳转的视图内路径（带筛选参数）。 */
  target: string;
}

/** 分布条行。 */
export interface DistributionRow {
  id: string;
  label: string;
  count: number;
  /** 相对最大值的宽度（4–100），用于条形图。 */
  percent: number;
  /** 占全量比例文案。 */
  shareText: string;
}

/** 带索引的查询参数构造器（只写非空值）。 */
export function adminHref(path: string, params: Record<string, string | number | null | undefined> = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * 物品视图深链（总览分布/低库存条目跳转用）。
 *
 * 路径带 `/admin` 前缀：`/admin` 是同一 SPA 内的独立入口路由，深链必须是绝对路径，
 * 不能依赖相对路径（视图嵌套在 `/admin` 下的子路由）。
 */
export function itemsHref(params: Record<string, string | number | null | undefined> = {}): string {
  return adminHref("/admin/items", params);
}

/** 低库存视图深链。 */
export function lowStockHref(params: Record<string, string | number | null | undefined> = {}): string {
  return adminHref("/admin/low-stock", params);
}

/** 总览 KPI：顺序与信息架构一致（物品/房间/柜子/待归位/低库存/临期）。 */
export function buildOverviewKpis(stats: AdminStatsResponse): OverviewKpi[] {
  const { counts } = stats;
  const categoryCount = stats.byCategory.length;
  const roomCount = stats.byRoom.length;
  return [
    {
      id: "items",
      label: "物品总数",
      value: counts.items,
      unit: "件",
      hint: `${categoryCount} 个分类 · ${counts.cabinets} 个柜子`,
      icon: "box",
      tone: "accent",
      target: itemsHref(),
    },
    {
      id: "rooms",
      label: "房间",
      value: counts.rooms,
      unit: "个",
      hint: `${counts.cabinets} 个柜体分布其中`,
      icon: "house",
      tone: "ok",
      target: "/admin/cabinets",
    },
    {
      id: "cabinets",
      label: "柜子",
      value: counts.cabinets,
      unit: "个",
      hint: `${roomCount} 个房间 · ${counts.inboxContainers} 个待归位收纳盒`,
      icon: "door",
      tone: "info",
      target: "/admin/cabinets",
    },
    {
      id: "inbox",
      label: "待归位",
      value: counts.inboxItems,
      unit: "件",
      hint: counts.inboxItems > 0 ? "等待归位入柜" : "全部已归位",
      icon: "pin",
      tone: "warn",
      target: itemsHref({ filter: "inbox" }),
    },
    {
      id: "low-stock",
      label: "低库存",
      value: counts.lowStock,
      unit: "件",
      hint: counts.lowStock > 0 ? "低于补货线，建议补货" : "全部高于补货线",
      icon: "bell",
      tone: "danger",
      target: "/admin/low-stock",
    },
    {
      id: "expiring",
      label: "临期",
      value: counts.expiring,
      unit: "件",
      hint: counts.expiring > 0 ? "即将到期，优先使用" : "暂无临期物品",
      icon: "clock",
      tone: "muted",
      target: itemsHref({ filter: "expiring" }),
    },
  ];
}

/** 分布条宽度：相对本组最大值，保留最小可见宽度。 */
function barPercent(count: number, max: number): number {
  if (max <= 0) return 0;
  return Math.max(4, Math.round((count / max) * 100));
}

/** 房间分布：保持服务端顺序（服务端已按房间排序）。 */
export function buildRoomDistribution(stats: AdminStatsResponse, limit?: number): DistributionRow[] {
  const entries = limit === undefined ? stats.byRoom : stats.byRoom.slice(0, limit);
  const max = Math.max(1, ...stats.byRoom.map((room) => room.itemCount));
  const total = stats.byRoom.reduce((sum, room) => sum + room.itemCount, 0);
  return entries.map((room) => ({
    id: room.roomId,
    label: room.roomName,
    count: room.itemCount,
    percent: barPercent(room.itemCount, max),
    shareText: formatRatio(room.itemCount / Math.max(1, total)),
  }));
}

/** 分类分布：展示前 N 类，其余聚合为「其他」（只做展示聚合，不改变服务端事实）。 */
export function buildCategoryDistribution(
  stats: AdminStatsResponse,
  limit = 5,
): { rows: DistributionRow[]; otherCount: number; totalCategories: number } {
  const entries = stats.byCategory;
  const total = entries.reduce((sum, entry) => sum + entry.count, 0);
  const max = Math.max(1, ...entries.map((entry) => entry.count));
  const visible = entries.slice(0, limit);
  const rest = entries.slice(limit);
  const rows = visible.map((entry) => ({
    id: entry.category,
    label: entry.category,
    count: entry.count,
    percent: barPercent(entry.count, max),
    shareText: formatRatio(entry.count / Math.max(1, total)),
  }));
  const otherCount = rest.reduce((sum, entry) => sum + entry.count, 0);
  if (otherCount > 0) {
    rows.push({
      id: "__other__",
      label: "其他",
      count: otherCount,
      percent: barPercent(otherCount, max),
      shareText: formatRatio(otherCount / Math.max(1, total)),
    });
  }
  return { rows, otherCount, totalCategories: entries.length };
}

/** 模型覆盖摘要。 */
export interface OverviewModelSummary {
  entries: number;
  placeholderRateText: string;
  coverageText: string;
  publishedCount: number;
}

/** 模型摘要：发布数量来自服务端 `byStatus`，缺失字段不猜测。 */
export function buildModelSummary(stats: AdminStatsResponse): OverviewModelSummary {
  return {
    entries: stats.model.entries,
    placeholderRateText: formatRatio(stats.model.placeholderRate),
    coverageText: stats.model.coverage === null ? "—" : formatRatio(stats.model.coverage),
    publishedCount: stats.model.byStatus["published"] ?? 0,
  };
}

/** 存储摘要。 */
export interface OverviewStorageSummary {
  mediaBytesText: string;
  fileCount: number;
  diskUsedText: string;
}

/** 存储摘要：字节格式化复用 `features/admin/model`。 */
export function buildStorageSummary(stats: AdminStatsResponse): OverviewStorageSummary {
  return {
    mediaBytesText: formatBytes(stats.storage.mediaBytes),
    fileCount: stats.storage.fileCount,
    diskUsedText: formatRatio(stats.storage.diskUsedRatio),
  };
}

/** 统计生成时间文案。 */
export function generatedAtText(updatedAt: string): string {
  return formatDateTime(updatedAt);
}

/** 空家庭判定：没有任何房间/柜子/物品时展示三步引导空态。 */
export function isOverviewEmpty(stats: AdminStatsResponse): boolean {
  return stats.counts.rooms === 0 && stats.counts.cabinets === 0 && stats.counts.items === 0;
}

/** 低库存列表行：保留服务端顺序（最多 20 条）。 */
export function lowStockRows(stats: AdminStatsResponse): AdminStatsResponse["lowStock"] {
  return stats.lowStock;
}

/** 临期列表行。 */
export function expiringRows(stats: AdminStatsResponse): AdminStatsResponse["expiring"] {
  return stats.expiring;
}

/** 低库存行副文案：数值只消费服务端字段。 */
export function lowStockQuantityText(
  item: AdminStatsResponse["lowStock"][number],
): string {
  if (!item.inventory) return `${item.quantity} ${item.unit}`;
  return `剩余 ${item.inventory.remaining}/${item.inventory.total} ${item.inventory.unit}`;
}

/** 分布/列表跳转：房间用 roomId，分类用分类名（服务端 `category` 参数）。 */
export function roomTarget(roomId: string): string {
  return itemsHref({ room: roomId });
}

/** 分类分布跳转目标。 */
export function categoryTarget(category: string): string {
  return itemsHref({ category });
}

/** 最近入库查询用的最小参数（按创建时间倒序，条数与设计卡片一致）。 */
export const RECENT_ITEMS_QUERY = { sort: "createdAt", limit: 5 } as const;

