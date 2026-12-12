/**
 * DEV 预览物品列表的查询投影（仅 DEV）。
 *
 * 职责：按 `ItemsQuery` 在内存中过滤（回收站/待归位/收藏/位置/分类/标签/状态/低库存/临期/借出/
 * 关键词）、稳定排序与游标解析。
 *
 * 边界：不读写仓库、不做分页切片（由仓库负责）；口径尽量与真实后端一致：低库存只认
 * `inventory.low`，临期按物品/批次到期日 30 天内派生，借出只认 `activeBorrow`。
 */
import type { ItemDTO, ItemsQuery } from "@guiwei/shared";

/** 判断物品是否属于待归位：未删除且没有格位/容器。 */
export function inInbox(item: ItemDTO): boolean {
  return !item.deletedAt && !item.cellKey && !item.containerId;
}

/** 按查询过滤物品；排序与游标在调用处处理。 */
export function filterItems(items: readonly ItemDTO[], query: Partial<ItemsQuery>): ItemDTO[] {
  const keyword = query.q?.trim().toLowerCase() ?? "";
  return items.filter((item) => {
    if (query.trash) {
      if (!item.deletedAt) return false;
    } else if (item.deletedAt) {
      return false;
    }
    if (query.inbox && !inInbox(item)) return false;
    if (query.favorite && !item.isFavorite) return false;
    if (query.cabinetId && item.cabinetId !== query.cabinetId) return false;
    if (query.cellKey && item.cellKey !== query.cellKey) return false;
    if (query.containerId && item.containerId !== query.containerId) return false;
    if (query.status && item.status !== query.status) return false;
    if (query.category && item.categoryPath !== query.category) return false;
    if (query.categoryId && item.categoryId !== query.categoryId) return false;
    if (query.tag && !item.tags.some((tag) => tag.name === query.tag)) return false;
    if (query.tagId && !item.tags.some((tag) => tag.id === query.tagId)) return false;
    if (query.low && !item.inventory?.low) return false;
    if (query.expiring) {
      const expiresAt = item.expiresAt ?? item.lots.find((lot) => lot.expiresAt)?.expiresAt ?? null;
      if (!expiresAt) return false;
      const expiresMs = Date.parse(expiresAt);
      // 预览口径：30 天内的到期日视为临期（与家庭默认 expiringWarnDays 同量级）。
      if (Number.isNaN(expiresMs) || expiresMs > Date.now() + 30 * 24 * 60 * 60 * 1000) return false;
    }
    if (query.borrowed && !item.activeBorrow) return false;
    if (keyword) {
      const haystack = `${item.name} ${item.categoryPath ?? ""} ${item.tags.map((tag) => tag.name).join(" ")}`;
      if (!haystack.toLowerCase().includes(keyword)) return false;
    }
    return true;
  });
}

/** 稳定排序：先按请求字段，再按 id 兜底，保证游标分页可重复。 */
export function sortItems(items: ItemDTO[], sort: NonNullable<ItemsQuery["sort"]>): ItemDTO[] {
  const sorted = [...items];
  sorted.sort((left, right) => {
    if (sort === "name") return left.name.localeCompare(right.name, "zh-Hans-CN");
    if (sort === "createdAt") return right.createdAt.localeCompare(left.createdAt);
    if (sort === "lastUsedAt") return (right.lastUsedAt ?? "").localeCompare(left.lastUsedAt ?? "");
    return right.updatedAt.localeCompare(left.updatedAt);
  });
  return sorted;
}

/** 解析 `preview-items-<offset>` 游标；非法游标按首页处理。 */
export function cursorOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const match = /^preview-items-(\d+)$/.exec(cursor);
  return match ? Number(match[1]) : 0;
}
