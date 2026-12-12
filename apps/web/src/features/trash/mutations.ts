/**
 * 回收站批量恢复 / 批量彻底删除。
 *
 * 约束：逐项调用服务端端点（物品/柜子/收纳盒各自的 restore|purge），返回稳定的逐项结果；
 * 单行失败不中止后续行，部分成功不回滚；恢复结果按放置字段判定是否「改为待归位」。
 * 写后统一失效回收站三类查询与对应资源族，页面不手工改缓存。
 */
import { useMutation, useQueryClient, type QueryClient, type UseMutationResult } from "@tanstack/react-query";

import { QK } from "../../data/query/query-keys";
import {
  invalidateCabinetWrite,
  invalidateContainerWrite,
  invalidateItemWrite,
} from "../../data/query/invalidation";
import { useDataSource } from "../../data/datasource/context";
import type { AppError } from "../../data/http/app-error";
import { runSequential, type BatchItemResult } from "../batch/model";
import {
  containerRestoredToInbox,
  describeTrashError,
  itemRestoredToInbox,
} from "./model";

/** 回收站资源种类；与页签一致。 */
export type TrashResourceKind = "item" | "cabinet" | "container";

/** 批量操作的单行输入（名称用于结果面板）。 */
export interface TrashBatchRecord {
  id: string;
  name: string;
}

/** 批量操作变量。 */
export interface TrashBatchVariables {
  kind: TrashResourceKind;
  records: readonly TrashBatchRecord[];
}

/** 按资源种类失效回收站查询与资源族。 */
async function invalidateTrashWrite(
  queryClient: QueryClient,
  kind: TrashResourceKind,
): Promise<void> {
  await Promise.all([
    kind === "item"
      ? invalidateItemWrite(queryClient)
      : kind === "cabinet"
        ? invalidateCabinetWrite(queryClient)
        : invalidateContainerWrite(queryClient),
    queryClient.invalidateQueries({ queryKey: QK.trash.items }),
    queryClient.invalidateQueries({ queryKey: QK.trash.cabinets }),
    queryClient.invalidateQueries({ queryKey: QK.trash.containers }),
  ]);
}

/** 批量恢复；结果中的 `inbox` 表示原位置不可用、改为进入待归位。 */
export function useBatchRestoreTrashMutation(): UseMutationResult<
  BatchItemResult[],
  AppError,
  TrashBatchVariables
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, records }) => {
      const outcomes = await runSequential(records, async (record) => {
        if (kind === "item") {
          const result = await dataSource.items.restore(record.id);
          return itemRestoredToInbox(result.data.item);
        }
        if (kind === "cabinet") {
          await dataSource.cabinets.restore(record.id);
          return false;
        }
        const result = await dataSource.containers.restore(record.id);
        return containerRestoredToInbox(result.data.container);
      });
      return outcomes.map(({ entry, value, error }): BatchItemResult => {
        if (error !== null) {
          return {
            id: entry.id,
            name: entry.name,
            status: "error",
            message: describeTrashError(error, "restore"),
          };
        }
        return value
          ? {
              id: entry.id,
              name: entry.name,
              status: "inbox",
              message: "原位置已不存在，已放入待归位",
            }
          : { id: entry.id, name: entry.name, status: "success" };
      });
    },
    onSettled: (_data, _error, variables) => {
      void invalidateTrashWrite(queryClient, variables.kind);
    },
  });
}

/** 批量彻底删除（仅物品与收纳盒；柜子为 P1 边界不调用）。 */
export function useBatchPurgeTrashMutation(): UseMutationResult<
  BatchItemResult[],
  AppError,
  TrashBatchVariables
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, records }) => {
      const outcomes = await runSequential(records, async (record) => {
        if (kind === "item") {
          await dataSource.items.purge(record.id);
          return true;
        }
        if (kind === "container") {
          await dataSource.containers.purge(record.id);
          return true;
        }
        // 柜子彻底删除为 P1 边界：页面不渲染入口，这里防御性拒绝而不是伪造成功。
        throw new Error("柜子彻底删除暂不开放");
      });
      return outcomes.map(({ entry, error }): BatchItemResult =>
        error === null
          ? { id: entry.id, name: entry.name, status: "success" }
          : {
              id: entry.id,
              name: entry.name,
              status: "error",
              message: describeTrashError(error, "purge"),
            },
      );
    },
    onSettled: (_data, _error, variables) => {
      void invalidateTrashWrite(queryClient, variables.kind);
    },
  });
}
