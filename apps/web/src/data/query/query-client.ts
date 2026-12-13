/**
 * 查询缓存客户端与默认策略。
 *
 * 权威依据：`frontend.md` §6.2「读策略」与 §6.6「离线只读缓存」。
 *
 * 设计取舍：
 * - HTTP 层已对读请求做网络错误/5xx 重试，查询层不再重复重试业务错误；
 * - 窗口聚焦与重连时重取 `stale` 查询（多端读刷新），不做后台轮询；
 * - 缓存按会话隔离：登出/401 时调用方整库清空（`queryClient.clear()`），
 *   与此处的 `clearOnUnauthorized` 钩子配合；启用持久化时会同时清空 localStorage；
 * - 只读查询持久化由 `persist-query-cache` 实现：成功查询写 localStorage，启动时回填为
 *   “过期数据”，在线重取、离线可读；写请求与敏感资源不进入持久化。
 */
import { onlineManager, QueryCache, QueryClient, type QueryClientConfig } from "@tanstack/react-query";

import { AppError, isAppError } from "../http/app-error";
import {
  createBrowserQueryCachePersistence,
  createQueryCachePersistence,
  type QueryCachePersistence,
  type QueryCachePersistenceOptions,
} from "./persist-query-cache";

/**
 * 各资源的新鲜度（毫秒），与 frontend §6.2 表一一对应。
 *
 * 新鲜度策略按「单人自写立刻可见」设定：
 * - 核心可变资源（首页/房间/柜体/场景/位置树/物品/借还/通知/模型目录/搜索）`staleTime` 为 0：
 *   每次挂载/聚焦都向服务端校验一次。这不是正确性的替代——写后可见由失效矩阵保证；
 *   `staleTime=0` 只兜「漏失效」与「他处/后台期间的变化」，服务端 ETag（场景/位置树）
 *   让校验退化为 304 小响应；
 * - 低变更资源（会话/家庭/分类标签目录/管理台）保留 60–300 秒新鲜度，靠显式失效驱动；
 * - 任务（job）实时，由 SSE/轮询驱动。
 */
export const STALE_TIMES = {
  /** 会话：启动必取；页面聚焦不重取。 */
  session: 5 * 60_000,
  /** 家庭/成员/偏好。 */
  family: 60_000,
  /** 首页聚合：挂载/聚焦即校验（写后失效矩阵覆盖）。 */
  home: 0,
  /** 房间列表。 */
  rooms: 0,
  /** 位置树：物品详情/移动选择器/批量打印共用；挂载即校验。 */
  locations: 0,
  /** 柜体列表。 */
  cabinets: 0,
  /** 柜体场景：进入 3D 后取 full；条件读 304 复用，写后清条件缓存。 */
  scene: 0,
  /** 物品列表/柜内列表/详情族。 */
  items: 0,
  /** 分类/标签目录：变更频率低，写后显式失效。 */
  taxonomy: 120_000,
  /** 借还记录：与物品状态同源，写后显式失效；挂载即校验。 */
  borrows: 0,
  /** 搜索/找物。 */
  search: 0,
  /** 通知/提醒：挂载/聚焦即校验。 */
  notify: 0,
  /** 模型目录/匹配候选：发布/归档后显式失效；挂载即校验。 */
  models: 0,
  /** 管理台列表：写后显式失效，保留短新鲜度避免页面切换重复拉取。 */
  admin: 60_000,
  /** 任务：实时，由 SSE/轮询驱动。 */
  job: 0,
} as const;

/** 资源 → 新鲜度；未列出的查询使用默认值。 */
export type StaleTimeResource = keyof typeof STALE_TIMES;

export interface AppQueryClientOptions {
  /** 401 全局处理：清空缓存由会话层执行，这里只暴露回调。 */
  onUnauthorized?: () => void;
  /** 额外覆盖项，装配时用于测试或特殊策略。 */
  overrides?: QueryClientConfig;
  /**
   * 只读查询缓存持久化：
   * - 省略：浏览器环境自动使用 localStorage，非浏览器（测试/SSR）不启用；
   * - `false`：关闭持久化（单元测试常用）；
   * - 配置对象或已创建的控制器：注入自定义存储。
   */
  persistence?: false | QueryCachePersistence | QueryCachePersistenceOptions;
}

/**
 * 查询是否应重试：网络错误与 5xx 允许一次重试；业务错误（4xx）不重试。
 * HTTP 层已对读请求做过退避重试，查询层只兜底一次，避免放大请求。
 */
function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false;
  if (isAppError(error)) return error.isNetworkError || error.status >= 500;
  return false;
}

/** 离线写兜底：抛出可读 AppError，而不是让 mutation 进入 paused 等待重连。 */
function assertOnlineForWrite(): void {
  if (onlineManager.isOnline()) return;
  throw new AppError({
    code: "NOT_READY",
    status: 0,
    title: "当前离线，操作需要联网后再试",
    detail: "写请求没有提交；恢复网络后重试。",
  });
}

/**
 * 创建应用查询客户端。
 *
 * @param options 401 回调与测试覆盖项。
 */
export function createAppQueryClient(options: AppQueryClientOptions = {}): QueryClient {
  const queryCache = new QueryCache({
    onError: (error) => {
      // 查询级 401：交给会话层清缓存并跳登录；HTTP 层的 onUnauthorized 负责单次请求语义。
      if (isAppError(error) && error.status === 401) options.onUnauthorized?.();
    },
  });
  const client = new QueryClient({
    queryCache,
    defaultOptions: {
      queries: {
        staleTime: STALE_TIMES.items,
        gcTime: 5 * 60_000,
        retry: shouldRetryQuery,
        refetchOnWindowFocus: true,
        // 重连无条件校验：网络恢复后 stale 查询可能已错过服务端变化。
        refetchOnReconnect: "always",
        // 离线时返回错误而不是无限挂起：页面态由 error / offline-readonly 决定。
        networkMode: "online",
        throwOnError: false,
      },
      mutations: {
        // 写请求不自动重试；幂等重试必须由用户操作显式触发并复用幂等键。
        retry: false,
        networkMode: "online",
        // 离线时在命令层直接失败并给出可读原因，避免 TanStack 把写请求无限挂起；
        // 页面仍应禁用按钮并说明（这里只做最后一道兜底）。
        onMutate: () => {
          assertOnlineForWrite();
        },
      },
    },
    ...options.overrides,
  });

  const persistence = resolvePersistence(options.persistence);
  if (persistence) {
    // 先恢复再订阅：恢复本身通过 setQueryData 写入，不应被当作新的“成功查询”反复写盘。
    persistence.restore(client);
    persistence.attach(client);
    const clear = client.clear.bind(client);
    // 登出/401 的调用方只会拿到 QueryClient；在不改会话层的前提下，把 clear 视为
    // “清空整库 + 清空持久化”，避免把上一个会话的只读缓存留给下一个用户。
    client.clear = () => {
      persistence.clear();
      clear();
    };
  }

  return client;
}

/** 解析持久化选项：区分控制器实例与配置对象。 */
function resolvePersistence(
  option: AppQueryClientOptions["persistence"],
): QueryCachePersistence | null {
  if (option === false) return null;
  if (option === undefined) return createBrowserQueryCachePersistence();
  if (isPersistenceInstance(option)) return option;
  return createQueryCachePersistence(option);
}

/** 是否为已创建的持久化控制器（而非配置对象）。 */
function isPersistenceInstance(
  value: QueryCachePersistence | QueryCachePersistenceOptions,
): value is QueryCachePersistence {
  return typeof (value as QueryCachePersistence).restore === "function";
}

/** 按资源前缀设置查询默认值（在 `queryFn` 的 `meta` 中使用）。 */
export function staleTimeFor(resource: StaleTimeResource): number {
  return STALE_TIMES[resource];
}

/** 供全局 401 钩子复用：清空查询缓存（不处理离线快照，由离线缓存模块负责）。 */
export function clearQueryCache(client: QueryClient): void {
  client.clear();
}

export type { QueryClient };
