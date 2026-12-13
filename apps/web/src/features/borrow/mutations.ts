/**
 * 借还记录查询与写操作。
 *
 * 约束：
 * - 列表走游标分页（状态筛选：借出中/已逾期/已归还/全部），`overdue` 由服务端派生；
 * - 借出/归还成功后更新详情缓存并失效物品族与借还列表，避免到期文案与状态标签不一致；
 * - 借出/归还是服务端状态机写：409（重复借出/无未归还记录）不重试，界面刷新后重试。
 */
import { useInfiniteQuery, useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type {
  BorrowRecordStatusFilter,
  BorrowRecordsResponse,
  BorrowRequest,
  BorrowResponse,
  ReturnRequest,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import type { AppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";
import { invalidateItemWrite } from "../../data/query/invalidation";
import { STALE_TIMES } from "../../data/index";
import type { ItemResponse } from "@guiwei/shared";

/** 借还记录列表（游标分页）。 */
export function useBorrowRecordsQuery(status: BorrowRecordStatusFilter) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.borrows.list({ status }), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.borrows,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.borrows.list(
        { status, limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as BorrowRecordsResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 借出/归还成功后：先用响应更新详情缓存，再按失效矩阵刷新列表与借还记录。 */
async function settleBorrowWrite(
  queryClient: ReturnType<typeof useQueryClient>,
  itemId: string,
  response: BorrowResponse,
): Promise<void> {
  queryClient.setQueryData<ItemResponse>(QK.items.detail(itemId), { item: response.item });
  await Promise.all([
    invalidateItemWrite(queryClient, { itemId }),
    queryClient.invalidateQueries({ queryKey: QK.borrows.all }),
  ]);
}

/** 登记借出（状态置 lent；同一物品重复借出 409）。 */
export function useBorrowItemMutation(itemId: string): UseMutationResult<BorrowResponse, AppError, BorrowRequest> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.items.borrow(itemId, input)).data,
    onSuccess: (response) => {
      void settleBorrowWrite(queryClient, itemId, response);
    },
  });
}

/** 登记归还（状态回 stored；无未归还记录 409）。 */
export function useReturnItemMutation(itemId: string): UseMutationResult<BorrowResponse, AppError, ReturnRequest> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.items.return(itemId, input)).data,
    onSuccess: (response) => {
      void settleBorrowWrite(queryClient, itemId, response);
    },
  });
}

/** 按物品 id 归还（管理台借还列表行级操作）。 */
export function useReturnBorrowedItemMutation(): UseMutationResult<
  BorrowResponse,
  AppError,
  { itemId: string; input?: ReturnRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, input }) => (await dataSource.items.return(itemId, input ?? {})).data,
    onSuccess: (response, variables) => {
      void settleBorrowWrite(queryClient, variables.itemId, response);
    },
  });
}
