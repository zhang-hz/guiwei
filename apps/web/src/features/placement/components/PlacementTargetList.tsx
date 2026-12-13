/**
 * 位置目标列表（房间 → 柜体 → 格位 → 收纳盒）。
 *
 * 职责：渲染位置树中的可移动目标；位置树已加载但没有目标时渲染空态与「去新建柜子」行动。
 * 约束：容量只展示不裁决；位置树未加载完成时显示加载文案，不把「还没取到」误报成空态。
 */
import type { ReactNode } from "react";
import type { LocationTreeResponse } from "@guiwei/shared";

import { Button } from "../../../components/ui/Button";
import placementStyles from "../../../components/surfaces/placement/PlacementPicker.module.css";
import { Icon } from "../../../lib/icons";
import {
  EMPTY_PLACEMENT_ACTION,
  EMPTY_PLACEMENT_TITLE,
  hasPlacementTargets,
  type PlacementTarget,
} from "../model";
import listsStyles from "../../../components/screens/ItemLists.module.css";

export function PlacementTargetList({
  tree,
  onSelect,
  disabled = false,
  onCreateCabinet,
  testIdPrefix,
}: {
  /** 位置树；undefined 表示仍在加载。 */
  tree: LocationTreeResponse | undefined;
  onSelect: (target: PlacementTarget, label: string) => void;
  /** 提交中禁用所有目标，避免重复点击。 */
  disabled?: boolean;
  /** 空态「去新建柜子」行动；缺省时只展示说明（例如没有路由上下文的复用场景）。 */
  onCreateCabinet?: () => void;
  /** testid 前缀，保持各页面选择器稳定（如 `inbox-move`）。 */
  testIdPrefix: string;
}): ReactNode {
  if (!tree) {
    return (
      <p className={placementStyles.loading} data-testid={`${testIdPrefix}-loading`}>
        正在加载位置…
      </p>
    );
  }

  if (!hasPlacementTargets(tree)) {
    return (
      <section className={placementStyles.empty} data-testid={`${testIdPrefix}-empty`}>
        <p className={placementStyles.emptyText}>{EMPTY_PLACEMENT_TITLE}</p>
        {onCreateCabinet && (
          <Button
            variant="primary"
            size="sm"
            onClick={onCreateCabinet}
            testId={`${testIdPrefix}-empty-create-cabinet`}
          >
            {EMPTY_PLACEMENT_ACTION}
          </Button>
        )}
      </section>
    );
  }

  return (
    <>
      {tree.rooms.map((room) => (
        <section key={room.id} className="inbox-move-room">
          <div className={`${listsStyles.inboxMoveRoomTitle} inbox-move-room__title`}>{room.name}</div>
          {room.cabinets.map((cabinet) => (
            <div key={cabinet.id} className="inbox-move-cabinet">
              <div className={`${listsStyles.inboxMoveCabinetTitle} inbox-move-cabinet__title`}>{cabinet.name}</div>
              {cabinet.cells.map((cell) => (
                <div key={cell.key} className="inbox-move-cell">
                  <button
                    type="button"
                    className="list-row list-row--tap"
                    onClick={() =>
                      onSelect({ cellKey: cell.key }, `${room.name} / ${cabinet.name} / ${cell.label}`)
                    }
                    disabled={disabled}
                    data-testid={`${testIdPrefix}-cell-${cell.key}`}
                    data-cell-key={cell.key}
                    data-cell-label={cell.label}
                  >
                    <span className="list-row__icon">
                      <Icon name="layers" size={16} strokeWidth={1.9} />
                    </span>
                    <span className="list-row__body">
                      <span className="list-row__title">{cell.label}</span>
                      <span className="list-row__caption">
                        {cell.itemCount} 件物品 · {cell.containerCount} 个收纳盒
                      </span>
                    </span>
                  </button>
                  {cell.containers.map((container) => (
                    <button
                      key={container.id}
                      type="button"
                      className="list-row list-row--tap inbox-move-container"
                      onClick={() =>
                        onSelect(
                          { containerId: container.id },
                          `${room.name} / ${cabinet.name} / ${cell.label} / ${container.name}`,
                        )
                      }
                      disabled={disabled}
                      data-testid={`${testIdPrefix}-container-${container.id}`}
                      data-container-id={container.id}
                    >
                      <span className="list-row__icon">
                        <Icon name="box" size={15} strokeWidth={1.9} />
                      </span>
                      <span className="list-row__body">
                        <span className="list-row__title">{container.name}</span>
                        <span className="list-row__caption">收纳盒内 · {container.itemCount} 件</span>
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
