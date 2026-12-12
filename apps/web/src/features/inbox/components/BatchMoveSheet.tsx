/**
 * 待归位批量位置选择 Sheet。
 *
 * 职责：为已选物品选择一个格位/收纳盒；选中即提交批量归位（逐项结果显示在页面结果面板）。
 * 边界：目标列表与空态复用 `PlacementTargetList`；空位置树时提供「去新建柜子」。
 */
import type { ReactNode } from "react";
import type { LocationTreeResponse } from "@guiwei/shared";
import { Button } from "../../../components/ui/Button";

import { Sheet } from "../../../components/layout/Sheet";
import {
  PlacementTargetList,
} from "../../placement/components/PlacementTargetList";
import type { PlacementTarget } from "../../placement/model";

export function BatchMoveSheet({
  open,
  count,
  tree,
  onSelect,
  onClose,
  onCreateCabinet,
}: {
  open: boolean;
  /** 已选物品数。 */
  count: number;
  tree: LocationTreeResponse | undefined;
  onSelect: (target: PlacementTarget, label: string) => void;
  onClose: () => void;
  /** 空位置树的「去新建柜子」行动。 */
  onCreateCabinet?: () => void;
}): ReactNode {
  return (
    <Sheet open={open} onClose={onClose} title="批量归位到" subtitle={`已选 ${count} 件物品`} detent="large">
      <div data-testid="inbox-batch-move-sheet">
        <p className="inbox-move-hint">部分失败可以单独重试。</p>
        <PlacementTargetList
          tree={tree}
          onSelect={onSelect}
          onCreateCabinet={onCreateCabinet}
          testIdPrefix="inbox-batch"
        />
        <Button variant="ghost" block onClick={onClose}>
          取消
        </Button>
      </div>
    </Sheet>
  );
}
