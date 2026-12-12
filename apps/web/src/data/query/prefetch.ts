/**
 * 只读查询的空闲/交互意图预热。
 *
 * 目的：弱网下页面首次进入时，读查询未就绪会把整页渲染成「正在加载…」状态。
 * 这里在启动空闲期提前触发 Tab 页与常用推入页的固定查询，并在用户把指针/焦点
 * 移到链接上的瞬间预取目标页数据，使切换时直接命中缓存。
 *
 * 边界：
 * - 只用 `QK` 工厂与 `DataSource` 读方法，不重算统计、权限等业务规则；
 *   页面自身的 feature query 仍是唯一读入口，这里只是把相同查询提前触发；
 * - 查询键与参数必须与 feature query 保持一致。若未来页面调整参数而这里未跟进，
 *   预热会落到另一个缓存条目上——只会浪费带宽，不会写入错误形状的缓存数据；
 * - 分页查询统一用 `prefetchInfiniteQuery`，保证缓存形状与 `useInfiniteQuery`
 *   期望的 `{ pages, pageParams }` 一致，避免污染页面缓存；
 * - 会话未就绪、离线、saveData/2G 由调用方通过 {@link isNetworkWarmupAllowed} 跳过；
 * - 失败必须静默：失败留给页面自身的错误态，这里不抛错、不写 console.error；
 * - 查询缓存持久化的 storage 异常已在 `persist-query-cache` 内部兜底（写入失败只是不持久化），
 *   因此存储异常不会中断预热。
 */
import type { QueryClient } from "@tanstack/react-query";
import type {
  HistoryResponse,
  ItemListResponse,
  NotificationListResponse,
} from "@guiwei/shared";

import type { DataSource } from "../datasource/types";
import type { ReadOptions, ReadResult } from "../http/types";
import { isBrowserOnline } from "./use-online-status";
import { QK } from "./query-keys";
import { STALE_TIMES } from "./query-client";

/** 浏览器网络提示（Network Information API 只在部分浏览器提供，缺失时按不限流处理）。 */
export interface ConnectionInfo {
  saveData?: boolean;
  effectiveType?: string;
}

/**
 * 是否应推迟预取（纯函数，便于单测）。
 *
 * 判定依据只有浏览器明确声明的省流/慢网：`saveData` 表示用户主动省流量，
 * `2g`/`slow-2g` 下提前拉取只会拖慢当前页面；其它情况不猜测带宽。
 */
export function shouldDeferWarmup(connection?: ConnectionInfo | null): boolean {
  if (!connection) return false;
  if (connection.saveData === true) return true;
  return connection.effectiveType === "slow-2g" || connection.effectiveType === "2g";
}

/** 读取当前网络提示；非浏览器环境返回 null。 */
export function readConnectionInfo(): ConnectionInfo | null {
  if (typeof navigator === "undefined") return null;
  const candidate = (navigator as Navigator & { connection?: ConnectionInfo }).connection;
  return candidate ?? null;
}

/** 预取总开关：离线或受限网络直接跳过；调用方在真正发起预取前重新判定。 */
export function isNetworkWarmupAllowed(): boolean {
  return isBrowserOnline() && !shouldDeferWarmup(readConnectionInfo());
}

/** 单个普通（非分页）预热查询：键、新鲜度与读方法都与页面使用的 feature query 一致。 */
interface WarmupQuery {
  queryKey: readonly unknown[];
  staleTime: number;
  read: (dataSource: DataSource, options: ReadOptions) => Promise<ReadResult<unknown>>;
}

/** 包装普通查询的 `queryFn`：与 `useReadQuery` 相同的读语义（304 视为异常，成功只取 data）。 */
function createWarmupQueryFn(
  dataSource: DataSource,
  read: WarmupQuery["read"],
): (context: { signal: AbortSignal }) => Promise<unknown> {
  return async ({ signal }) => {
    const result = await read(dataSource, { signal });
    if (result.notModified) {
      throw new Error("条件读返回 304，但预热查询未接入离线快照");
    }
    return result.data;
  };
}

/** 预热一组普通查询；单条失败不影响其它查询，全部失败也不抛错。 */
async function prefetchReads(
  queryClient: QueryClient,
  dataSource: DataSource,
  queries: readonly WarmupQuery[],
): Promise<void> {
  await Promise.allSettled(
    queries.map((entry) =>
      queryClient.prefetchQuery({
        queryKey: entry.queryKey,
        staleTime: entry.staleTime,
        queryFn: createWarmupQueryFn(dataSource, entry.read),
      }),
    ),
  );
}

/**
 * Tab 页固定查询。
 *
 * 新鲜度直接复用 `STALE_TIMES`：预热的数据与页面自己取到的数据具有相同的过期语义，
 * 不新增一套缓存策略，避免「预热数据看起来新、实际早就该重取」的偏差。
 */
const TAB_QUERIES: readonly WarmupQuery[] = [
  {
    queryKey: QK.home.summary,
    staleTime: STALE_TIMES.home,
    read: (dataSource, options) => dataSource.home.summary(options),
  },
  {
    queryKey: QK.rooms,
    staleTime: STALE_TIMES.rooms,
    read: (dataSource, options) => dataSource.rooms.list(undefined, options),
  },
  {
    queryKey: QK.cabinets.list,
    staleTime: STALE_TIMES.cabinets,
    read: (dataSource, options) => dataSource.cabinets.list(undefined, options),
  },
  // 家庭 Tab 的整页加载态由「家庭设置 + 成员」两个查询决定，同属固定 Tab 查询。
  {
    queryKey: QK.family.settings,
    staleTime: STALE_TIMES.family,
    read: (dataSource, options) => dataSource.family.get(options),
  },
  {
    queryKey: QK.family.members,
    staleTime: STALE_TIMES.family,
    read: (dataSource, options) => dataSource.family.listMembers(options),
  },
];

/** 位置树：物品详情、待归位、移动选择器共用，代价是一次中等大小读。 */
const LOCATION_TREE_QUERY: WarmupQuery = {
  queryKey: QK.locations.tree({ withContainers: true }),
  staleTime: STALE_TIMES.locations,
  read: (dataSource, options) => dataSource.cabinets.getLocationTree(undefined, options),
};

/** 提醒规则（提醒中心页面区块）。 */
const REMINDERS_QUERY: WarmupQuery = {
  queryKey: QK.notify.reminders,
  staleTime: STALE_TIMES.notify,
  read: (dataSource, options) => dataSource.notify.listReminders(options),
};

/** 通知偏好（提醒中心/家庭页共享）。 */
const NOTIFY_PREFERENCES_QUERY: WarmupQuery = {
  queryKey: QK.me.preferences,
  staleTime: STALE_TIMES.family,
  read: (dataSource, options) => dataSource.family.getPreferences(options),
};

/**
 * 推入页共用的基础查询（空闲期预热）。
 *
 * - 位置树：物品详情、待归位、移动选择器共用；
 * - 通知 / 提醒规则：从首页与空间页固定入口进入的推入页首屏查询。
 */
const PUSH_QUERIES: readonly WarmupQuery[] = [
  LOCATION_TREE_QUERY,
  REMINDERS_QUERY,
  NOTIFY_PREFERENCES_QUERY,
];

/**
 * 待归位列表的查询键与参数。
 *
 * 必须与 `features/item/queries` 的 `useInboxItemsQuery` 一致：键为
 * `[...QK.items.list({ key, ...query }), "infinite"]`，页参数与首页相同。
 * 页面实现仍是权威；这里只需保证缓存键相同即可让页面直接命中。
 */
const INBOX_QUERY = { inbox: true, limit: 20, sort: "updatedAt" } as const;

/** 通知列表的查询键与参数；与 `features/notify/queries` 的「全部」筛选一致。 */
const NOTIFY_QUERY = { filter: "all", kind: "all" } as const;

/** 分页查询的 `getNextPageParam`：与页面 feature query 保持同一判定（有下一页才给游标）。 */
function nextCursorOf(lastPage: { hasMore: boolean; nextCursor: string | null }): string | undefined {
  return lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined;
}

/**
 * 待归位列表首屏预热（分页查询）。
 *
 * 用 `prefetchInfiniteQuery` 而不是 `prefetchQuery`：页面用 `useInfiniteQuery` 读取，
 * 缓存必须是 `{ pages, pageParams }` 形状；写错形状会让页面渲染异常。
 */
async function prefetchInboxItems(queryClient: QueryClient, dataSource: DataSource): Promise<void> {
  await queryClient.prefetchInfiniteQuery({
    queryKey: [...QK.items.list({ key: "inbox", ...INBOX_QUERY }), "infinite"],
    staleTime: STALE_TIMES.items,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }): Promise<ItemListResponse> => {
      const result = await dataSource.items.list(
        { ...INBOX_QUERY, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      if (result.notModified) throw new Error("条件读返回 304，但预热查询未接入离线快照");
      return result.data as ItemListResponse;
    },
    getNextPageParam: (lastPage: ItemListResponse) => nextCursorOf(lastPage),
  });
}

/** 通知列表首屏预热（分页查询，默认「全部」筛选）。 */
async function prefetchNotifications(
  queryClient: QueryClient,
  dataSource: DataSource,
): Promise<void> {
  await queryClient.prefetchInfiniteQuery({
    queryKey: [...QK.notify.list(NOTIFY_QUERY), "infinite"],
    staleTime: STALE_TIMES.notify,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }): Promise<NotificationListResponse> => {
      const result = await dataSource.notify.list(
        { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      if (result.notModified) throw new Error("条件读返回 304，但预热查询未接入离线快照");
      return result.data as NotificationListResponse;
    },
    getNextPageParam: (lastPage: NotificationListResponse) => nextCursorOf(lastPage),
  });
}

/**
 * 空闲预热 Tab 固定查询。
 *
 * 调用方负责在会话就绪且网络允许时调用；本函数自身吞掉单查询失败（`allSettled`），
 * 返回的 Promise 只在极端同步异常时 reject，调用方仍应 `.catch` 兜底。
 */
export async function prefetchTabQueries(
  queryClient: QueryClient,
  dataSource: DataSource,
): Promise<void> {
  await prefetchReads(queryClient, dataSource, TAB_QUERIES);
}

/**
 * 空闲预热推入页基础查询（位置树 / 待归位首屏 / 通知首屏 / 提醒规则 / 通知偏好）。
 *
 * 分页查询各自独立 `allSettled`：任一失败只影响该页首屏，不阻断其它预热。
 */
export async function prefetchPushPageQueries(
  queryClient: QueryClient,
  dataSource: DataSource,
): Promise<void> {
  await Promise.allSettled([
    prefetchReads(queryClient, dataSource, PUSH_QUERIES),
    prefetchInboxItems(queryClient, dataSource),
    prefetchNotifications(queryClient, dataSource),
  ]);
}

/** 物品详情路径前缀；详情页是「列表 → 详情」的高频推入页。 */
const ITEM_DETAIL_PREFIX = "/items/";

/** 从 `/items/:id` 取物品 id；不是详情路径或含多余段时返回 null。 */
function itemIdFromPathname(pathname: string): string | null {
  if (!pathname.startsWith(ITEM_DETAIL_PREFIX)) return null;
  const raw = pathname.slice(ITEM_DETAIL_PREFIX.length);
  if (!raw || raw.includes("/")) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * 物品详情页查询预热。
 *
 * 详情页首屏只被 `QK.items.detail` 阻塞；位置树是移动/位置文案的依赖，
 * 历史分页失败也只是该区块空着，因此这里预取详情 + 位置树 + 历史首页。
 */
async function prefetchItemDetail(
  queryClient: QueryClient,
  dataSource: DataSource,
  itemId: string,
): Promise<void> {
  await Promise.allSettled([
    prefetchReads(queryClient, dataSource, [
      {
        queryKey: QK.items.detail(itemId),
        staleTime: STALE_TIMES.items,
        read: (source, options) => source.items.get(itemId, options),
      },
      LOCATION_TREE_QUERY,
    ]),
    queryClient.prefetchInfiniteQuery({
      queryKey: [...QK.items.history(itemId), "infinite"],
      staleTime: STALE_TIMES.items,
      initialPageParam: null as string | null,
      queryFn: async ({ pageParam, signal }): Promise<HistoryResponse> => {
        const result = await dataSource.items.history(
          itemId,
          { cursor: pageParam ?? undefined, limit: 20 },
          { signal },
        );
        if (result.notModified) throw new Error("条件读返回 304，但预热查询未接入离线快照");
        return result.data as HistoryResponse;
      },
      getNextPageParam: (lastPage: HistoryResponse) => nextCursorOf(lastPage),
    }),
  ]);
}

/**
 * 交互意图预热：在链接导航发生前，预取目标页的首屏数据查询。
 *
 * 只覆盖「列表 → 详情/收件箱/提醒中心」这三类高频推入页；其它页面没有固定可预取的
 * 目标 id（例如柜体场景依赖具体柜体且载荷较大），交给页面自身加载。
 * 失败静默：所有预热都经 `allSettled`/`catch`，不会产生未处理 rejection。
 */
export async function prefetchIntentPageQueries(
  queryClient: QueryClient,
  dataSource: DataSource,
  pathname: string,
): Promise<void> {
  try {
    const itemId = itemIdFromPathname(pathname);
    if (itemId) {
      await prefetchItemDetail(queryClient, dataSource, itemId);
      return;
    }
    if (pathname === "/inbox") {
      await Promise.allSettled([
        prefetchInboxItems(queryClient, dataSource),
        prefetchReads(queryClient, dataSource, [LOCATION_TREE_QUERY]),
      ]);
      return;
    }
    if (pathname === "/notifications") {
      await Promise.allSettled([
        prefetchNotifications(queryClient, dataSource),
        prefetchReads(queryClient, dataSource, [REMINDERS_QUERY, NOTIFY_PREFERENCES_QUERY]),
      ]);
    }
  } catch {
    // 意图预取是纯优化：任何异常都不应冒泡到事件处理器或控制台。
  }
}
