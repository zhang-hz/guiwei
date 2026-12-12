/**
 * 待归位批量归位的纯逻辑。
 *
 * 职责：按列表顺序逐项移动，把成功/失败映射为统一逐项结果；失败原因复用物品写的可读错误映射。
 * 约束：顺序执行、部分成功不回滚；目标位置来自位置选择器，单件与批量共用同一契约形状。
 */
import type { ItemSummaryDTO } from "@guiwei/shared";

import { runSequential, type BatchItemResult } from "../batch/model";
import { describeItemListError } from "../item/model";
import type { PlacementTarget } from "../placement/model";

/** 批量归位输入。 */
export interface InboxBatchMoveInput {
  items: readonly ItemSummaryDTO[];
  target: PlacementTarget;
}

/** 批量归位的执行端口（由 mutation 注入，纯逻辑测试可注入假实现）。 */
export type MoveInboxItem = (item: ItemSummaryDTO, target: PlacementTarget) => Promise<unknown>;

/**
 * 逐项归位并汇总结果。
 *
 * 部分成功语义：单行失败不中断后续行，返回顺序与输入一致，页面据此保留失败项供重试。
 */
export async function moveInboxBatch(
  items: readonly ItemSummaryDTO[],
  target: PlacementTarget,
  move: MoveInboxItem,
): Promise<BatchItemResult[]> {
  const outcomes = await runSequential(items, (item) => move(item, target));
  return outcomes.map(({ entry, error }) =>
    error === null
      ? { id: entry.id, name: entry.name, status: "success" as const }
      : {
          id: entry.id,
          name: entry.name,
          status: "error" as const,
          message: describeItemListError(error, "move"),
        },
  );
}

/** 从当前列表按 id 取回物品（保持列表顺序）；用于重试时重建输入。 */
export function inboxItemsById(
  items: readonly ItemSummaryDTO[],
  ids: readonly string[],
): ItemSummaryDTO[] {
  return items.filter((item) => ids.includes(item.id));
}
