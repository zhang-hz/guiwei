/**
 * 添加物品的位置选择面板。
 *
 * 职责：从 `GET /locations` 的位置树选择唯一位置：待归位、格位、收纳盒或子盒；
 * 容器属于格位，选中容器时只提交容器 id（可选携带格位键供展示）。
 *
 * 交互：与详情页移动共用 `PlacementPicker`——待归位、最近位置、搜索与五级层级一致；
 * 底部只有一颗确认按钮，选位置不再即时关闭；位置树为空时引导建柜/加收纳盒。
 *
 * 约束：容量只用于展示（ADR-131），件位已满不阻止选择；位置树缺失时仍可保存到待归位。
 */
import { useEffect, useMemo, useState } from "react";
import type { LocationTreeResponse } from "@guiwei/shared";

import { ActionBar } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import placementStyles from "../../../components/surfaces/placement/PlacementPicker.module.css";
import { Icon } from "../../../lib/icons";
import { usePlatformNavigate } from "../../../platform/usePlatformNavigate";
import {
  findPlacementOption,
  flattenPlacementTargets,
  isInboxSelection,
  placementSelectionLabel,
  placementSelectionShortLabel,
  type PlacementSelection,
} from "../../placement/model";
import { PlacementPicker } from "../../placement/components/PlacementPicker";
import type { AddItemLocation } from "../add-model";

/** 把添加页的位置草稿转成选择器选择。 */
function selectionFromAdd(current: AddItemLocation): PlacementSelection {
  if (current.kind === "inbox") return { inbox: true };
  if (current.kind === "cell") return { cellKey: current.cellKey };
  return { containerId: current.containerId };
}

/** 把选择结果转回添加页位置；容器尽量补出所在格位键。 */
function addLocationFromSelection(
  selection: PlacementSelection,
  tree: LocationTreeResponse | undefined,
): AddItemLocation {
  if (isInboxSelection(selection)) return { kind: "inbox" };
  if ("cellKey" in selection) return { kind: "cell", cellKey: selection.cellKey };
  const option = findPlacementOption(flattenPlacementTargets(tree), selection);
  return {
    kind: "container",
    containerId: selection.containerId,
    ...(option ? { cellKey: option.cellKey } : {}),
  };
}

export function AddLocationPicker({
  open,
  current,
  tree,
  loading,
  error,
  onClose,
  onSelect,
}: {
  open: boolean;
  current: AddItemLocation;
  tree: LocationTreeResponse | undefined;
  loading: boolean;
  error: boolean;
  onClose: () => void;
  onSelect: (location: AddItemLocation) => void;
}) {
  const navigate = usePlatformNavigate();
  const [selected, setSelected] = useState<PlacementSelection | null>(() =>
    selectionFromAdd(current),
  );

  // 每次打开都用最新草稿作为初始选择；关闭期间草稿可能被外部修改（扫码回填等）。
  useEffect(() => {
    if (open) setSelected(selectionFromAdd(current));
  }, [open, current]);

  const options = useMemo(() => flattenPlacementTargets(tree), [tree]);
  const selectedLabel = selected ? placementSelectionLabel(selected, tree) : null;
  const shortLabel = selected ? placementSelectionShortLabel(selected, options) : "";
  const blockedReason =
    selected !== null && !isInboxSelection(selected) && !tree
      ? loading
        ? "正在读取位置树，先选择「待归位」即可保存"
        : "位置读取失败，先选择「待归位」即可保存"
      : null;
  const inboxSelected = selected !== null && isInboxSelection(selected);

  const confirm = () => {
    if (!selected || blockedReason) return;
    onSelect(addLocationFromSelection(selected, tree));
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="选择位置"
      subtitle="先放待归位，或选择格位、收纳盒或子盒"
      detent="large"
      footerVariant="flush"
      footer={
        <ActionBar
          variant="inline"
          testId="add-location-actions"
          notice={
            <span
              className={placementStyles.notice}
              data-blocked={blockedReason ? "1" : "0"}
              data-testid="add-location-notice"
            >
              {blockedReason ??
                (inboxSelected
                  ? "保存后可在待归位页统一安排位置。"
                  : `目标：${selectedLabel ?? "未选择"}`)}
            </span>
          }
          primary={{
            label: inboxSelected ? "确认暂不归位" : `确认选择「${shortLabel || "位置"}」`,
            testId: "add-location-confirm",
            disabled: selected === null || blockedReason !== null,
            onClick: confirm,
          }}
        />
      }
    >
      <div data-testid="add-location-sheet">
        {error && tree && (
          <div className={placementStyles.error} role="status" data-testid="add-location-stale">
            <Icon name="shield" size={14} strokeWidth={2} />
            <span>位置刷新失败：当前展示上次读取的位置，保存前请确认。</span>
          </div>
        )}
        <PlacementPicker
          tree={tree}
          loading={loading}
          error={error}
          selected={selected}
          onSelect={setSelected}
          current={selectionFromAdd(current)}
          flush
          onCreateCabinet={() => {
            onClose();
            navigate("/new-cabinet");
          }}
          onCreateContainer={() => {
            onClose();
            navigate("/spaces");
          }}
          testIdPrefix="add-location"
        />
      </div>
    </Sheet>
  );
}
