/**
 * 格位详情 Sheet：格位内物品/收纳盒、叠放与容量展示。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 容量只展示：`pickedCell.capacity` 来自服务端（超出仅提示）；收纳盒容量优先服务端展示值。
 *
 * 视觉：格位/收纳盒/物品行的共享视觉在
 * `components/surfaces/cabinet/CabinetSheets.module.css`。
 * 内容节奏只由共享布局原语提供——区块之间 `Stack gap="section"`、收纳盒区块内
 * 编辑器/叠放方式/行列表之间 `Stack gap="group"`、行与行 `Stack gap="field"`、
 * 行内文字 `Stack gap="tight"`；本文件不声明 margin/gap。
 */
import { ContainerStackDesigner } from "../../container/ContainerStackDesigner";
import { Icon } from "../../../lib/icons";
import { ItemThumb } from "../../../components/ItemPreview";
import { SheetSection, Stack } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
import { stockLabel } from "../../../data/model";
import shared from "../../../components/surfaces/cabinet/CabinetSheets.module.css";
import { containerCapacityPoints } from "../scene/adapter";
import {
  capacityOverText,
  capacityText,
  cellEmptyHint,
} from "../scene/view-model";
import type { CabinetScreenState } from "../useCabinetScreenState";

/** 底层的叠放预设；只写布局数据，容量仍由共享纯函数计算。 */
const STACK_PRESETS = [
  { key: "row" as const, label: "并排" },
  { key: "one-two" as const, label: "1 托 2" },
  { key: "two-one" as const, label: "2 托 1" },
  { key: "one-four" as const, label: "1 托 4" },
  { key: "two-two" as const, label: "2 × 2" },
];

export function CellDetailSheet({ state }: { state: CabinetScreenState }) {
  const {
    navigate,
    updateContainer,
    canWrite,
    cabinet,
    containers,
    sheetOpen,
    setSheetOpen,
    openContainerIds,
    setContainerSheetId,
    dragContainerId,
    setDragContainerId,
    toggleContainer,
    pickedCell,
    cellItems,
    directItems,
    cellContainers,
    drawerCount,
    openItem,
    openContainerEditor,
    reorderContainers,
    applyStackPreset,
  } = state;
  const overText = pickedCell ? capacityOverText(pickedCell.capacity) : null;
  return (
    <>
      <Sheet
        open={sheetOpen && Boolean(pickedCell)}
        onClose={() => setSheetOpen(false)}
        title={pickedCell?.label ?? ""}
        subtitle={`${cellItems.length} 件物品${cellContainers.length > 0 ? ` · ${cellContainers.length} 个收纳盒` : ""}${drawerCount > 0 && pickedCell?.kind === "drawer" ? " · 已抽开" : ""}`}
      >
        {pickedCell && (
          <Stack gap="section" data-testid="cell-detail-sheet">
            {state.cellDetailStatus !== "ready" && (
              <div
                className="container-tip"
                data-testid="cell-detail-status"
                data-state={state.cellDetailStatus}
                role="status"
              >
                {state.cellDetailStatus === "loading"
                  ? "正在读取格位详情…"
                  : "格位详情没有加载出来，当前显示场景快照"}
                {state.cellDetailStatus === "error" && (
                  <Button variant="ghost" size="sm" onClick={state.retryCellDetail}>
                    重试
                  </Button>
                )}
              </div>
            )}

            <Stack gap="field">
              <Stack
                direction="horizontal"
                gap="field"
                align="center"
                className={shared.cellCapacity}
                data-testid="cabinet-capacity-note"
                data-over={pickedCell.capacity.over > 0 ? "1" : "0"}
              >
                <span>格位{capacityText(pickedCell.capacity)}</span>
                <span className={shared.cellCapacityBar}>
                  <span
                    className={shared.cellCapacityFill}
                    style={{
                      width: `${Math.min(
                        100,
                        (pickedCell.capacity.usedPoints /
                          Math.max(1, pickedCell.capacity.capacityPoints)) *
                          100,
                      )}%`,
                    }}
                  />
                </span>
              </Stack>
              {overText && (
                <div className={`container-tip ${shared.tipWarn}`} data-tone="over">
                  {overText}
                </div>
              )}
            </Stack>

            <Stack gap="field">
              <Button
                variant="primary"
                block
                disabled={!canWrite}
                onClick={() => openContainerEditor(pickedCell.key)}
                testId="cell-detail-create-container"
              >
                <Icon name="plus" size={16} strokeWidth={2.4} />
                新建收纳盒
              </Button>
              {!canWrite && (
                <div className="container-tip" data-testid="cell-detail-create-readonly">
                  只读成员不能创建收纳盒。
                </div>
              )}
            </Stack>

            <SheetSection
              title="收纳盒"
              aside={cellContainers.length > 0 ? `${cellContainers.length} 个` : undefined}
            >
              <Stack gap="group">
                {canWrite && cellContainers.length >= 1 && (
                  <ContainerStackDesigner
                    containers={cellContainers}
                    onChange={(updates) => {
                      for (const update of updates) {
                        void updateContainer(update.id, { placement: update.placement });
                      }
                    }}
                  />
                )}

                {canWrite && cellContainers.length >= 2 && (
                  <Stack
                    direction="horizontal"
                    gap="field"
                    align="center"
                    className={shared.stackPresets}
                  >
                    <span className={shared.stackPresetsLabel}>叠放方式</span>
                    <Stack
                      direction="horizontal"
                      gap="field"
                      className={shared.stackPresetsOptions}
                    >
                      {STACK_PRESETS.map((preset) => (
                        <button
                          key={preset.key}
                          className="chip"
                          onClick={() => void applyStackPreset(preset.key)}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </Stack>
                  </Stack>
                )}

                {cellContainers.length === 0 ? (
                  <Stack
                    direction="horizontal"
                    gap="field"
                    align="center"
                    justify="center"
                    className={shared.containerEmpty}
                    data-testid="cell-empty-hint"
                  >
                    <Icon name="box" size={22} strokeWidth={1.7} />
                    <span>这个格位还没有收纳盒</span>
                  </Stack>
                ) : (
                  <Stack gap="field">
                    {[...cellContainers]
                      .sort((a, b) => {
                        const pa = a.placement ?? { layer: 0, column: 0, units: 1 };
                        const pb = b.placement ?? { layer: 0, column: 0, units: 1 };
                        return pa.layer - pb.layer || pa.column - pb.column;
                      })
                      .map((container, index, list) => {
                        const open = openContainerIds.includes(container.id);
                        const placement = container.placement ?? { layer: 0, column: 0, units: 1 };
                        const capacityPoints = containerCapacityPoints(container);
                        const previous = list[index - 1];
                        const next = list[index + 1];
                        return (
                          <Stack
                            key={container.id}
                            direction="horizontal"
                            gap="field"
                            align="center"
                            className={shared.containerRow}
                            data-dragging={dragContainerId === container.id ? "1" : undefined}
                            data-testid={`cabinet-container-${container.id}`}
                            draggable={canWrite}
                            onDragStart={(event) => {
                              if (!canWrite) return;
                              setDragContainerId(container.id);
                              if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
                            }}
                            onDragOver={(event) => {
                              if (canWrite) event.preventDefault();
                            }}
                            onDrop={(event) => {
                              event.preventDefault();
                              if (!canWrite) return;
                              if (dragContainerId) void reorderContainers(dragContainerId, container.id);
                              setDragContainerId(null);
                            }}
                            onDragEnd={() => setDragContainerId(null)}
                          >
                            <span className={shared.containerHandle}>
                              <Icon name="move" size={15} strokeWidth={1.8} />
                            </span>
                            <Stack
                              as="button"
                              direction="horizontal"
                              gap="field"
                              align="center"
                              className={shared.containerMain}
                              onClick={() => setContainerSheetId(container.id)}
                            >
                              <span
                                className={shared.containerDot}
                                style={{ background: container.color }}
                              />
                              <Stack as="span" gap="tight" className={shared.containerBody}>
                                <span className={shared.containerName}>{container.name}</span>
                                <span className={shared.containerMeta}>
                                  第 {placement.layer + 1} 层 ·{" "}
                                  {container.displayCapacity.usedPoints} / {capacityPoints} 件位 ·{" "}
                                  {open ? "已打开" : "已合上"}
                                </span>
                              </Stack>
                            </Stack>
                            <button
                              className={shared.containerToggle}
                              aria-expanded={open}
                              onClick={() => toggleContainer(container.id)}
                            >
                              {open ? "合上" : "打开"}
                            </button>
                            <Stack as="span" gap="tight">
                              <button
                                type="button"
                                className="room-order-btn room-order-btn--compact"
                                data-testid={`container-order-up-${container.id}`}
                                aria-label={`上移 ${container.name}`}
                                disabled={!canWrite || !previous}
                                onClick={() => {
                                  if (previous) void reorderContainers(container.id, previous.id);
                                }}
                              >
                                <Icon name="chevronUp" size={13} strokeWidth={2.2} />
                              </button>
                              <button
                                type="button"
                                className="room-order-btn room-order-btn--compact"
                                data-testid={`container-order-down-${container.id}`}
                                aria-label={`下移 ${container.name}`}
                                disabled={!canWrite || !next}
                                onClick={() => {
                                  if (next) void reorderContainers(container.id, next.id);
                                }}
                              >
                                <Icon name="chevronDown" size={13} strokeWidth={2.2} />
                              </button>
                            </Stack>
                          </Stack>
                        );
                      })}
                  </Stack>
                )}
              </Stack>
            </SheetSection>

            {directItems.length + cellContainers.length === 0 && (
              <Stack gap="field" align="center" className={shared.cellEmpty}>
                <Icon name="box" size={26} strokeWidth={1.6} />
                <span>{cellEmptyHint(cellContainers.length > 0)}</span>
                <button
                  className="btn btn--tint btn--sm"
                  data-testid="cell-empty-add"
                  disabled={!canWrite}
                  onClick={() =>
                    navigate(`/add?cabinet=${cabinet.id}&cell=${pickedCell.key}`)
                  }
                >
                  放入物品
                </button>
              </Stack>
            )}

            {cellItems.length > 0 && (
              <SheetSection title="物品" aside={`${cellItems.length} 件`}>
                <Stack gap="tight">
                  {cellItems.map((item) => (
                    <Stack
                      key={item.id}
                      as="button"
                      direction="horizontal"
                      gap="field"
                      align="center"
                      className={shared.cellItem}
                      onClick={() => openItem(item.id)}
                    >
                      <ItemThumb item={item} size={54} />
                      <Stack as="span" gap="tight" className={shared.cellItemBody}>
                        <Stack
                          as="span"
                          direction="horizontal"
                          gap="tight"
                          align="center"
                          className={shared.cellItemName}
                        >
                          {item.name}
                          {item.quantity > 1 && (
                            <span className={shared.cellItemQty}>×{item.quantity}</span>
                          )}
                        </Stack>
                        <span className={shared.cellItemMeta}>
                          {item.category}
                          {stockLabel(item) ? ` · ${stockLabel(item)}` : ""}
                          {item.containerId
                            ? ` · ${
                                containers.find((container) => container.id === item.containerId)
                                  ?.name ?? "收纳盒"
                              }`
                            : ""}
                        </span>
                      </Stack>
                      <span className={shared.cellItemChevron}>
                        <Icon name="chevronRight" size={16} strokeWidth={2} />
                      </span>
                    </Stack>
                  ))}
                </Stack>
              </SheetSection>
            )}
          </Stack>
        )}
      </Sheet>
    </>
  );
}
