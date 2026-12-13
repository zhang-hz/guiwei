/**
 * 会话相关查询与命令。
 *
 * 职责：设备/登录会话列表读取与吊销、登出。
 * 约束：会话缓存与业务缓存同一套查询客户端；登出/401 时整库清空（由 Provider 与事件总线编排），
 *      本模块不直接操作路由，回跳由会话门完成。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type { SessionListResponse } from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import type { AppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";
import { STALE_TIMES, useReadQuery } from "../../data/index";
import { publishSessionEvent } from "./session-events";

/** 当前用户的会话（设备）列表；仅「自己」可读。 */
export function useSessionListQuery(enabled = true) {
  return useReadQuery(QK.sessions, (dataSource, options) => dataSource.auth.listSessions(options), {
    staleTime: STALE_TIMES.session,
    enabled,
  });
}

/** 吊销其他设备会话；成功后重取会话列表。 */
export function useRevokeSessionMutation(): UseMutationResult<
  void,
  AppError,
  string
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) => {
      await dataSource.auth.revokeSession(sessionId);
    },
    onSuccess: () => {
      // 账号页以 `GET /auth/account` 的会话列表为唯一数据源，吊销后两份缓存都必须失效。
      void queryClient.invalidateQueries({ queryKey: QK.sessions });
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}

/**
 * 登出：调用 `POST /auth/logout` 后清空查询缓存并广播 signed-out。
 * 网络失败也继续本地登出（清缓存 + 广播），避免用户被困在失效会话里。
 */
export function useLogoutMutation(): UseMutationResult<void, AppError, void> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      try {
        await dataSource.auth.logout();
      } catch {
        // 服务端登出失败不阻止本地清理：Cookie 可能仍有效，但客户端必须回到登录页。
      }
    },
    onSuccess: () => {
      queryClient.clear();
      publishSessionEvent({ type: "signed-out", source: "logout" });
    },
  });
}

/** 会话列表响应的视图类型别名（供组件标注类型使用）。 */
export type SessionList = SessionListResponse;
