/**
 * 库存、批次与库存流水查询。
 *
 * 数据流：`GET /items/:id/inventory`、`GET /items/:id/lots`、`GET /items/:id/lots/fefo-suggestion`、
 * `GET /items/:id/inventory/logs`。
 * 约束：页面只经本模块读取；库存与批次数据随查询缓存持久化，离线时展示最近一次成功结果。
 * 物品详情本身已带 `inventory`/`lots` 快照，页面可在专用查询失败时回退该快照（仍是服务端数据）。
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  FefoSuggestionResponse,
  InventoryLogsResponse,
  InventoryResponse,
  LotListResponse,
} from "@guiwei/shared";

import { QK, STALE_TIMES, useDataSource, useReadQuery } from "../../data/index";

/** 单项库存（带版本号，供 If-Match 写使用）。 */
export function useInventoryQuery(itemId: string | undefined) {
  return useReadQuery<InventoryResponse>(
    QK.items.inventory(itemId ?? ""),
    (dataSource, options) => dataSource.inventory.get(itemId ?? "", options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(itemId) },
  );
}

/** 批次列表（按到期日 NULLS LAST 排序，服务端口径）。 */
export function useLotsQuery(itemId: string | undefined) {
  return useReadQuery<LotListResponse>(
    QK.items.lots(itemId ?? ""),
    (dataSource, options) => dataSource.lots.list(itemId ?? "", options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(itemId) },
  );
}

/**
 * FEFO 建议：只在取用面板打开且数量合法时读取。
 * 建议仅用于确认“先到期先出”的分配，最终扣减以服务端事务为准。
 */
export function useFefoSuggestionQuery(itemId: string | undefined, amount: number, enabled: boolean) {
  return useReadQuery<FefoSuggestionResponse>(
    QK.items.fefo(itemId ?? "", amount),
    (dataSource, options) => dataSource.lots.fefoSuggestion(itemId ?? "", { amount }, options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(itemId) && enabled && amount >= 1 },
  );
}

/** 库存流水每页条数（与历史/批次面板的扫描密度一致）。 */
const STOCK_LOG_PAGE_SIZE = 20;

/**
 * 库存流水（游标分页，时间倒序）。
 *
 * 流水是只追加的服务端事实，客户端不重算余额；页面只展示动作、带符号数量、成员与备注。
 * 查询失败时保留物品详情里的库存/批次快照，流水区单独给出「暂不可用 + 重试」。
 */
export function useInventoryLogsQuery(itemId: string | undefined) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.items.inventoryLogs(itemId ?? "", { limit: STOCK_LOG_PAGE_SIZE }), "infinite"],
    enabled: Boolean(itemId),
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.items,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.inventory.listLogs(
        itemId ?? "",
        { cursor: pageParam ?? undefined, limit: STOCK_LOG_PAGE_SIZE },
        { signal },
      );
      return result.data as InventoryLogsResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}
