/**
 * 位置目标列表（房间 → 柜体 → 格位 → 收纳盒 → 子盒）。
 *
 * 职责：渲染位置树中的可移动目标，子盒缩进显示在父盒之后；位置树已加载但没有目标时
 * 渲染空态与「去新建柜子」行动。
 * 约束：容量只展示不裁决；位置树未加载完成时显示加载文案，不把「还没取到」误报成空态。
 */
import { Fragment, type ReactNode } from "react";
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

/** 顶层收纳盒或子盒的目标行；子盒带父盒名称供批量归位场景辨认层级。 */
function ContainerChoice({
  roomName,
  cabinetName,
  cellLabel,
  container,
  parentId,
  parentName,
  disabled,
  testIdPrefix,
  onSelect,
}: {
  roomName: string;
  cabinetName: string;
  cellLabel: string;
  container: { id: string; name: string; itemCount: number };
  parentId: string | null;
  parentName: string | null;
  disabled: boolean;
  testIdPrefix: string;
  onSelect: (target: PlacementTarget, label: string) => void;
}): ReactNode {
  return (
    <button
      type="button"
      className="list-row list-row--tap inbox-move-container"
      onClick={() =>
        onSelect(
          { containerId: container.id },
          parentName === null
            ? `${roomName} / ${cabinetName} / ${cellLabel} / ${container.name}`
            : `${roomName} / ${cabinetName} / ${cellLabel} / ${parentName} / ${container.name}`,
        )
      }
      disabled={disabled}
      data-testid={`${testIdPrefix}-container-${container.id}`}
      data-container-id={container.id}
      data-parent-container-id={parentId ?? undefined}
    >
      <span className="list-row__icon">
        <Icon name="box" size={15} strokeWidth={1.9} />
      </span>
      <span className="list-row__body">
        <span className="list-row__title">{container.name}</span>
        <span className="list-row__caption">
          {parentName === null
            ? `收纳盒内 · ${container.itemCount} 件`
            : `子盒 · 父盒 ${parentName} · ${container.itemCount} 件`}
        </span>
      </span>
    </button>
  );
}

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
                    <Fragment key={container.id}>
                      <ContainerChoice
                        roomName={room.name}
                        cabinetName={cabinet.name}
                        cellLabel={cell.label}
                        container={container}
                        parentId={null}
                        parentName={null}
                        disabled={disabled}
                        testIdPrefix={testIdPrefix}
                        onSelect={onSelect}
                      />
                      {container.children.length > 0 && (
                        <div className="inbox-move-cell inbox-move-container">
                          {container.children.map((child) => (
                            <ContainerChoice
                              key={child.id}
                              roomName={room.name}
                              cabinetName={cabinet.name}
                              cellLabel={cell.label}
                              container={child}
                              parentId={container.id}
                              parentName={container.name}
                              disabled={disabled}
                              testIdPrefix={testIdPrefix}
                              onSelect={onSelect}
                            />
                          ))}
                        </div>
                      )}
                    </Fragment>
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
