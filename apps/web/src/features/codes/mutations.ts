/**
 * 标签码写操作：补发码、转移、停用（与停用换新码组合）。
 *
 * 约束：
 * - 写后按标签域前缀失效：`codes`（实体行/列表/汇总/详情）+ `labels.prints`（记录筛选）；
 * - 转移/停用是真实状态变更，成功后必须让页面重新读取实体行（不能只改本地缓存）；
 * - 「停用并换新码」= 退役成功后再补发，任一步失败就地重试，不产生第二个码并存。
 */
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CodeView,
  IssueCodeRequest,
  LabelEntityType,
  RetireCodeRequest,
  TransferCodeResponse,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { AppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";

/** 标签域写后失效：码相关查询与打印记录。 */
export function invalidateLabelDomain(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: QK.codes.all });
  void queryClient.invalidateQueries({ queryKey: QK.labels.all });
}

/** 为无码实体补发码（`POST /codes`；非幂等，失败由用户重试）。 */
export function useIssueCodeMutation() {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<CodeView, AppError, IssueCodeRequest>({
    mutationFn: async (input) => (await dataSource.codes.issue(input)).data,
    onSuccess: () => invalidateLabelDomain(queryClient),
  });
}

/** 转移标签（单事务原子换绑；响应含被替换的目标旧码）。 */
export function useTransferCodeMutation(codeId: string) {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<TransferCodeResponse, AppError, { entityType: LabelEntityType; entityId: string }>({
    mutationFn: async (input) => (await dataSource.codes.transfer(codeId, input)).data,
    onSuccess: () => invalidateLabelDomain(queryClient),
  });
}

/** 停用码（终态；重复调用服务端幂等 200）。 */
export function useRetireCodeMutation(codeId: string) {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<CodeView, AppError, RetireCodeRequest>({
    mutationFn: async (input) => (await dataSource.codes.retire(codeId, input)).data,
    onSuccess: () => invalidateLabelDomain(queryClient),
  });
}

/** 「停用并换新码」组合结果。 */
export interface RetireAndIssueResult {
  /** 旧码（已退役）。 */
  retired: CodeView;
  /** 新码（同一实体重新绑定）。 */
  issued: CodeView;
}

/**
 * 停用并换新码（UI 组合动作：retire → issue → 打开新标签预览）。
 *
 * @param codeId 当前码 id。
 * @param entity 实体类型与 id（补发目标）。
 * @returns 组合 mutation；任一步失败整体 reject，页面就地重试。
 */
export function useRetireAndIssueMutation(codeId: string, entity: IssueCodeRequest) {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<RetireAndIssueResult, AppError, RetireCodeRequest>({
    mutationFn: async (input) => {
      const retired = (await dataSource.codes.retire(codeId, input)).data;
      const issued = (await dataSource.codes.issue(entity)).data;
      return { retired, issued };
    },
    onSuccess: () => invalidateLabelDomain(queryClient),
    onSettled: () => invalidateLabelDomain(queryClient),
  });
}
