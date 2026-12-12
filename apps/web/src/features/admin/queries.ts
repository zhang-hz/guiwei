/**
 * 管理台查询：统计、物品表格、任务、审计、存储、运维中心与单个任务进度。
 *
 * 约束：分页键不包含游标（游标在 pageParam 中）；任务进度与一键操作在终态停止轮询，
 * 避免空转请求；运维状态按固定间隔轮询以保持主机状态可见。页面不直接调用 DataSource。
 */
import { useInfiniteQuery, useQuery, type UseQueryResult } from "@tanstack/react-query";
import type {
  AdminAuditQuery,
  AdminAuditResponse,
  AdminItemsQuery,
  AdminItemsResponse,
  AdminJobsQuery,
  AdminJobsResponse,
  AdminMemberSecurityResponse,
  AdminOpsAction,
  AdminOpsStatus,
  AdminStatsResponse,
  AdminUsersResponse,
  CatalogProductListResponse,
  CatalogProductsQuery,
  ContainerListResponse,
  ContainersQuery,
  ImportTemplateResponse,
  JobResponse,
  StorageStatsResponse,
} from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import { useDataSource } from "../../data/datasource/context";
import { isTerminalJob } from "./model";

/** 运维中心状态轮询间隔：30 秒（状态由主机 timer 汇总，过密轮询没有收益）。 */
export const OPS_STATUS_POLL_MS = 30_000;

/** 一键操作结果轮询间隔：3 秒（host agent 串行消费队列，终态后停止）。 */
export const OPS_ACTION_POLL_MS = 3_000;

/** 管理台统计。 */
export function useAdminStatsQuery() {
  return useReadQuery<AdminStatsResponse>(
    QK.admin.stats,
    (dataSource, options) => dataSource.admin.stats(options),
    { staleTime: STALE_TIMES.admin },
  );
}

/**
 * 家庭用户目录（管理台人员表账号列；owner-only）。
 *
 * 两人/小家庭场景数据量小：一次取全量并在页面本地过滤，不走服务端分页/搜索，
 * 避免每次按键都产生请求（与「极简用户管理」的交互约束一致）。
 */
export function useAdminUsersQuery(enabled = true) {
  return useReadQuery<AdminUsersResponse>(
    QK.admin.users,
    (dataSource, options) => dataSource.admin.listUsers(undefined, options),
    { staleTime: STALE_TIMES.admin, enabled },
  );
}

/**
 * 成员安全总览（owner-only；会话/Passkey/恢复码治理事实）。
 *
 * `userId` 为 null 时不发起请求（未打开成员详情）；打开详情后 30 秒刷新，
 * 使吊销/停用后的设备列表能收敛，但不在后台持续轮询。
 */
export function useAdminMemberSecurityQuery(userId: string | null) {
  const dataSource = useDataSource();
  return useQuery({
    queryKey: QK.admin.userSecurity(userId ?? ""),
    enabled: Boolean(userId),
    staleTime: STALE_TIMES.admin,
    refetchInterval: userId ? OPS_ACTION_POLL_MS * 10 : false,
    queryFn: async ({ signal }) => {
      const result = await dataSource.admin.memberSecurity(userId ?? "", { signal });
      return result.data as AdminMemberSecurityResponse;
    },
  });
}

/** CSV 导入模板（列定义/样例/上限；低频，缓存 10 分钟）。 */
export function useImportTemplateQuery(enabled = true) {
  return useReadQuery<ImportTemplateResponse>(
    QK.admin.importTemplate,
    (dataSource, options) => dataSource.admin.importTemplate(options),
    { staleTime: 10 * 60_000, enabled },
  );
}

/** 管理台物品表格（游标分页；`total` 为筛选后总数）。 */
export function useAdminItemsQuery(query: AdminItemsQuery) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.admin.items(query), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.admin,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.admin.items(
        { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as AdminItemsResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 管理台任务列表（状态筛选 + 游标）。 */
export function useAdminJobsQuery(query: AdminJobsQuery, enabled = true) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.admin.jobs(query), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.job,
    enabled,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.admin.jobs(
        { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as AdminJobsResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 审计视图（游标）。 */
export function useAdminAuditQuery(query: AdminAuditQuery) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.admin.audit(query), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.admin,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.admin.audit(
        { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as AdminAuditResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 存储用量。 */
export function useAdminStorageQuery() {
  return useReadQuery<StorageStatsResponse>(
    QK.admin.storage,
    (dataSource, options) => dataSource.admin.storage(options),
    { staleTime: STALE_TIMES.admin },
  );
}

/**
 * 运维中心聚合状态（owner/admin 只读，30 秒轮询）。
 *
 * 状态文件缺失时服务端返回 200 + 空段 + warnings，而不是 404/500；
 * 页面据此渲染「可读空态 + 告警」，不把空态误判为错误。
 */
export function useAdminOpsStatusQuery() {
  return useReadQuery<AdminOpsStatus>(
    QK.admin.opsStatus,
    (dataSource, options) => dataSource.admin.opsStatus(options),
    { staleTime: 0, refetchInterval: OPS_STATUS_POLL_MS },
  );
}

/** 一键操作是否已到终态（终态停止轮询）。 */
export function isTerminalOpsAction(action: AdminOpsAction | null | undefined): boolean {
  return action ? action.status === "succeeded" || action.status === "failed" : false;
}

/**
 * 单次一键操作状态（按 requestId 轮询；终态后停止）。
 *
 * `requestId` 为 null 时不发起请求（页面未提交操作）。
 */
export function useAdminOpsActionQuery(requestId: string | null): UseQueryResult<AdminOpsAction> {
  const dataSource = useDataSource();
  return useQuery({
    queryKey: QK.admin.opsAction(requestId ?? ""),
    enabled: Boolean(requestId),
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const result = await dataSource.admin.opsActionRequest(requestId ?? "", { signal });
      return result.data as AdminOpsAction;
    },
    refetchInterval: (query) =>
      isTerminalOpsAction(query.state.data) ? false : OPS_ACTION_POLL_MS,
  });
}

/** 管理台收纳盒列表（按柜体筛选；容量只展示）。 */
export function useAdminContainersQuery(query: ContainersQuery) {
  return useReadQuery<ContainerListResponse>(
    QK.containers.list(query),
    (dataSource, options) => dataSource.containers.list(query, options),
    { staleTime: STALE_TIMES.cabinets },
  );
}

/** 商品目录游标分页（管理台浏览；服务端 scope/q 过滤）。 */
export function useAdminCatalogProductsQuery(query: CatalogProductsQuery) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.catalog.products(query), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.models,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.catalog.listProducts(
        { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as CatalogProductListResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 单任务进度（导出任务卡）；终态后停止轮询。 */
export function useJobQuery(jobId: string | null) {
  const dataSource = useDataSource();
  return useQuery({
    queryKey: QK.jobs.detail(jobId ?? ""),
    enabled: Boolean(jobId),
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const result = await dataSource.jobs.get(jobId ?? "", { signal });
      return result.data as JobResponse;
    },
    refetchInterval: (query) => (isTerminalJob(query.state.data?.job) ? false : 1_500),
  });
}
