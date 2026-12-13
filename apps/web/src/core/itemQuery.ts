import type { Item } from "../data/model";

/** 共享的物品检索匹配器：柜内列表、管理台筛选、未来的搜索建议都使用同一套字段优先级。 */
export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase();
}

export function itemSearchText(item: Item, containerName = ""): string {
  return [
    item.name,
    item.category,
    item.brand ?? "",
    item.barcode ?? "",
    containerName,
    ...item.tags,
  ]
    .join(" ")
    .toLowerCase();
}

export function matchesItemQuery(item: Item, query: string, containerName = ""): boolean {
  const normalized = normalizeQuery(query);
  if (!normalized) return true;
  return itemSearchText(item, containerName).includes(normalized);
}
