/**
 * 物品归位/移动 Sheet：待归位、最近位置与「房间 → 柜体 → 格位 → 收纳盒 → 子盒」五级选择。
 *
 * 数据来源：`GET /locations`（服务端格位 key 与容器链为唯一位置来源）；
 * 提交：`POST /items/:id/move`（If-Match 版本），成功后按失效矩阵刷新列表与位置树。
 *
 * 交互约束：
 * - 选中目标只更新选择，不立即写入；底部只有一颗确认按钮（要求见交互规格 §2.5）；
 * - 未选择/离线/只读/回收站时按钮禁用并说明原因，不出现无解释禁用或大片空白；
 * - 409/403/422/网络失败给可读原因；成功后记住最近位置，便于下次一键选择；
 * - 容量只展示不裁决；位置树为空时引导建柜或加收纳盒。
 */
import { useEffect, useMemo, useState } from "react";
import type { ItemSummaryDTO, LocationTreeResponse } from "@guiwei/shared";

import { ActionBar } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Icon } from "../../../lib/icons";
import placementStyles from "../../../components/surfaces/placement/PlacementPicker.module.css";
import { useOnlineStatus } from "../../../data/query/use-online-status";
import {
  describePlacementError,
  findPlacementOption,
  flattenPlacementTargets,
  isInboxSelection,
  placementConfirmLabel,
  placementSelectionLabel,
  type PlacementSelection,
} from "../../placement/model";
import { PlacementPicker } from "../../placement/components/PlacementPicker";
import { rememberPlacementSelection } from "../../placement/recent";
import { itemPlacementReason, itemPlacementView } from "../display-status";
import { useMoveItemByIdMutation } from "../mutations";

/** 移动反馈：成功文案或可读失败原因。 */
export interface MoveItemFeedback {
  tone: "error" | "notice";
  text: string;
}

/**
 * 物品当前位置（用于「当前」标记）；容器内物品优先标记实际容器（含子盒），
 * 格位内物品才标记格位；位置未确认时不把容器内物品标成待归位。
 */
function currentSelectionOf(
  item: ItemSummaryDTO,
  tree: LocationTreeResponse | undefined,
): PlacementSelection {
  const placement = itemPlacementView(item, tree);
  if (placement.kind === "placed") {
    if (item.containerId) return { containerId: item.containerId };
    return item.cellKey ? { cellKey: item.cellKey } : { inbox: true };
  }
  if (placement.kind === "resolving" && item.containerId) {
    return { containerId: item.containerId };
  }
  return { inbox: true };
}

/** 格位/容器目标选择 Sheet。 */
export function MoveItemSheet({
  open,
  item,
  tree,
  onClose,
  onFeedback,
  onCreateCabinet,
  onCreateContainer,
  canWrite = true,
  online: onlineProp,
  deleted = false,
}: {
  open: boolean;
  item: ItemSummaryDTO | null;
  tree: LocationTreeResponse | undefined;
  onClose: () => void;
  onFeedback: (feedback: MoveItemFeedback) => void;
  /** 位置树为空时的「去新建柜子」行动；缺省时只展示空态说明。 */
  onCreateCabinet?: () => void;
  /** 空态/无收纳盒时的「去添加收纳盒」行动。 */
  onCreateContainer?: () => void;
  /** 写权限；缺省按可写处理（待归位页已先做权限门禁）。 */
  canWrite?: boolean;
  /** 在线状态；缺省读取浏览器在线状态。 */
  online?: boolean;
  /** 物品是否在回收站（回收站内不允许移动）。 */
  deleted?: boolean;
}) {
  const move = useMoveItemByIdMutation();
  const browserOnline = useOnlineStatus();
  const online = onlineProp ?? browserOnline;
  const [selected, setSelected] = useState<PlacementSelection | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 每次打开（或切换物品）都从「未选择」开始：避免沿用上一次的目标或冲突提示。
  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setError(null);
  }, [open, item?.id]);

  const options = useMemo(() => flattenPlacementTargets(tree), [tree]);
  const current = useMemo(
    () => (item ? currentSelectionOf(item, tree) : null),
    [item, tree],
  );
  const currentPlacement = item ? itemPlacementView(item, tree) : null;
  const currentLabel =
    currentPlacement?.kind === "resolving"
      ? "位置确认中"
      : placementSelectionLabel(current ?? { inbox: true }, tree);
  const blockedReason = itemPlacementReason(
    { deletedAt: deleted ? "deleted" : null },
    canWrite,
    online,
  );
  // 位置树刷新后目标可能已消失：禁用确认并要求重选，避免提交必然 422 的格位键。
  const selectionChanged =
    selected !== null &&
    !isInboxSelection(selected) &&
    tree !== undefined &&
    !findPlacementOption(options, selected);
  const selectionReason = selectionChanged ? "所选位置已变化，请重新选择" : null;
  const submitBlockedReason = blockedReason ?? selectionReason;
  const confirmLabel = placementConfirmLabel(selected, options);
  const selectedLabel = selected ? placementSelectionLabel(selected, tree) : null;

  const notice = (() => {
    if (blockedReason) return blockedReason;
    if (selectionReason) return selectionReason;
    if (!selected) return "请选择一个格位、收纳盒或子盒，或选择「待归位」。";
    if (isInboxSelection(selected)) return "确认后位置会被清空，物品进入待归位。";
    return `目标：${selectedLabel}`;
  })();

  if (!item) return null;

  const commit = () => {
    if (!selected || submitBlockedReason) return;
    setError(null);
    const inbox = isInboxSelection(selected);
    move.mutate(
      {
        itemId: item.id,
        input: { to: inbox ? { inbox: true } : selected },
        version: item.version,
      },
      {
        onSuccess: () => {
          if (!inbox) rememberPlacementSelection(selected);
          onFeedback({
            tone: "notice",
            text: inbox ? "已移到待归位。" : `已归位到「${selectedLabel}」。`,
          });
          onClose();
        },
        onError: (mutationError) => {
          const text = describePlacementError(mutationError);
          setError(text);
          onFeedback({ tone: "error", text });
        },
      },
    );
  };

  const hasLocation = Boolean(item.cellKey ?? item.containerId);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={hasLocation ? "移动位置" : "归位物品"}
      subtitle={`${item.name} · 当前：${currentLabel}`}
      detent="large"
      footerVariant="flush"
      footer={
        <ActionBar
          variant="inline"
          testId="inbox-move-actions"
          notice={
            <span
              className={placementStyles.notice}
              data-blocked={submitBlockedReason ? "1" : "0"}
              data-testid="inbox-move-notice"
            >
              {notice}
            </span>
          }
          primary={{
            label: confirmLabel,
            testId: "inbox-move-confirm",
            busy: move.isPending,
            busyLabel: "正在移动…",
            disabled: submitBlockedReason !== null || selected === null,
            onClick: commit,
          }}
        />
      }
    >
      <div data-testid="inbox-move-sheet">
        {error && (
          <div
            className="inline-feedback inline-feedback--error"
            role="alert"
            data-testid="inbox-move-error"
          >
            <Icon name="shield" size={14} strokeWidth={2} />
            <span>{error}</span>
          </div>
        )}
        <PlacementPicker
          tree={tree}
          selected={selected}
          onSelect={(selection) => {
            setError(null);
            setSelected(selection);
          }}
          current={current}
          disabled={move.isPending}
          onCreateCabinet={onCreateCabinet}
          onCreateContainer={onCreateContainer}
          testIdPrefix="inbox-move"
        />
      </div>
    </Sheet>
  );
}
