/**
 * 待归位页面写操作：批量归位。
 *
 * 约束：逐项 `POST /items/:id/move`（If-Match 携带行版本），成功/失败都返回逐项结果；
 * 结束后统一失效物品族（列表、回收站、位置树、首页与管理统计），页面不手工清缓存。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type { ItemSummaryDTO } from "@guiwei/shared";

import type { AppError } from "../../data/http/app-error";
import { invalidateItemWrite } from "../../data/query/invalidation";
import { useDataSource } from "../../data/datasource/context";
import type { BatchItemResult } from "../batch/model";
import type { PlacementTarget } from "../placement/model";
import { moveInboxBatch } from "./model";

/** 批量归位变量：物品、目标位置。 */
export interface BatchMoveVariables {
  items: readonly ItemSummaryDTO[];
  target: PlacementTarget;
}

/** 按行批量归位；返回逐项结果，失败不中止后续行。 */
export function useBatchMoveInboxItemsMutation(): UseMutationResult<
  BatchItemResult[],
  AppError,
  BatchMoveVariables
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ items, target }) =>
      moveInboxBatch(items, target, async (item, to) => {
        await dataSource.items.move(item.id, { to }, { ifMatch: item.version });
      }),
    onSettled: () => {
      void invalidateItemWrite(queryClient);
    },
  });
}
