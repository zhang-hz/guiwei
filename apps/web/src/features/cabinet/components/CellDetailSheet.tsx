/**
 * 格位详情 Sheet：格位内物品/收纳盒、叠放与容量展示。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以
 * `CabinetScreenState` 注入，组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 容量只展示：`pickedCell.capacity` 来自服务端（超出仅提示）；收纳盒容量优先服务端展示值。
 * 容量以只读列表行与超出提示表达，不绘制占用条。
 *
 * 收纳盒列表行的拖拽排序与叠放可视化属于专用区域：拖拽行使用共享 `ListRow` 与
 * `RowButton`，拖拽/开合/排序仍由页面状态完成；`ContainerStackDesigner` 保留自身的
 * 视觉编辑器。格位内「新建收纳盒」打开顶层位置感知创建界面，并先关闭本格位 Sheet。
 *
 * 视觉：只使用共享布局原语与共享组件；本文件不声明 margin/gap/字号/私有视觉类与内联样式。
 */
import { Banner, Chip, ChipsScroller, ListRow, SheetSection, Stack, StatePanel } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button, IconButton, RowButton } from "../../../components/ui";
import { ContainerStackDesigner } from "../../container/ContainerStackDesigner";
import { Icon } from "../../../lib/icons";
import { ItemThumb } from "../../../components/ItemPreview";
import { stockLabel } from "../../../data/model";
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
    setQuickContainerOpen,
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
    reorderContainers,
    applyStackPreset,
  } = state;
  const overText = pickedCell ? capacityOverText(pickedCell.capacity) : null;
  const emptyCell = directItems.length + cellContainers.length === 0;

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
              <Banner
                icon={state.cellDetailStatus === "loading" ? "clock" : "box"}
                title={
                  state.cellDetailStatus === "loading"
                    ? "正在读取格位详情…"
                    : "格位详情没有加载出来，当前显示场景快照"
                }
                role={state.cellDetailStatus === "error" ? "alert" : "status"}
                actionLabel={state.cellDetailStatus === "error" ? "重试" : undefined}
                onAction={state.cellDetailStatus === "error" ? state.retryCellDetail : undefined}
                testId="cell-detail-status"
              />
            )}

            <Stack gap="group">
              <div
                className="list-group"
                data-testid="cabinet-capacity-note"
                data-over={pickedCell.capacity.over > 0 ? "1" : "0"}
              >
                <ListRow
                  leading={
                    <span className="list-row__icon" aria-hidden="true">
                      <Icon name="layers" size={16} strokeWidth={1.9} />
                    </span>
                  }
                  title="容量"
                  caption={`格位${capacityText(pickedCell.capacity)}`}
                />
              </div>
              {overText && (
                <Banner
                  icon="layers"
                  title={overText}
                  role="status"
                  testId="cell-capacity-over"
                />
              )}
            </Stack>

            <Stack gap="field">
              <Button
                variant="primary"
                block
                disabled={!canWrite}
                onClick={() => {
                  setSheetOpen(false);
                  setQuickContainerOpen(true);
                }}
                testId="cell-detail-create-container"
              >
                <Icon name="plus" size={16} strokeWidth={2.4} />
                新建收纳盒
              </Button>
              {!canWrite && (
                <Banner
                  icon="lock"
                  title="只读"
                  caption="只读成员不能创建收纳盒。"
                  role="note"
                  testId="cell-detail-create-readonly"
                />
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
                  <Stack gap="field">
                    <span className="form-label">叠放方式</span>
                    <ChipsScroller label="叠放方式">
                      {STACK_PRESETS.map((preset) => (
                        <Chip
                          key={preset.key}
                          onClick={() => void applyStackPreset(preset.key)}
                        >
                          {preset.label}
                        </Chip>
                      ))}
                    </ChipsScroller>
                  </Stack>
                )}

                {cellContainers.length === 0 ? (
                  <Banner
                    icon="box"
                    title="这个格位还没有收纳盒"
                    role="note"
                    testId="cell-empty-hint"
                  />
                ) : (
                  <div className="list-group">
                    {[...cellContainers]
                      .sort((a, b) => {
                        const pa = a.placement ?? { layer: 0, column: 0, units: 1 };
                        const pb = b.placement ?? { layer: 0, column: 0, units: 1 };
                        return pa.layer - pb.layer || pa.column - pb.column;
                      })
                      .map((container, index, list) => {
                        const open = openContainerIds.includes(container.id);
                        const placement = container.placement ?? {
                          layer: 0,
                          column: 0,
                          units: 1,
                        };
                        const capacityPoints = containerCapacityPoints(container);
                        const previous = list[index - 1];
                        const next = list[index + 1];
                        return (
                          <ListRow
                            key={container.id}
                            testId={`cabinet-container-${container.id}`}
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
                              if (dragContainerId) {
                                void reorderContainers(dragContainerId, container.id);
                              }
                              setDragContainerId(null);
                            }}
                            onDragEnd={() => setDragContainerId(null)}
                            leading={
                              <span className="list-row__icon" aria-hidden="true">
                                <Icon name="move" size={15} strokeWidth={1.8} />
                              </span>
                            }
                            trailing={
                              <Stack direction="horizontal" gap="tight" align="center">
                                <Chip
                                  active={open}
                                  testId={`container-toggle-${container.id}`}
                                  onClick={() => toggleContainer(container.id)}
                                >
                                  {open ? "合上" : "打开"}
                                </Chip>
                                <IconButton
                                  label={`上移 ${container.name}`}
                                  icon="chevronUp"
                                  size="sm"
                                  testId={`container-order-up-${container.id}`}
                                  disabled={!canWrite || !previous}
                                  onClick={() => {
                                    if (previous) {
                                      void reorderContainers(container.id, previous.id);
                                    }
                                  }}
                                />
                                <IconButton
                                  label={`下移 ${container.name}`}
                                  icon="chevronDown"
                                  size="sm"
                                  testId={`container-order-down-${container.id}`}
                                  disabled={!canWrite || !next}
                                  onClick={() => {
                                    if (next) {
                                      void reorderContainers(container.id, next.id);
                                    }
                                  }}
                                />
                              </Stack>
                            }
                          >
                            <RowButton
                              layout="stack"
                              onClick={() => setContainerSheetId(container.id)}
                            >
                              <span className="list-row__title u-wrap">{container.name}</span>
                              <span className="list-row__caption">
                                第 {placement.layer + 1} 层 ·{" "}
                                {container.displayCapacity.usedPoints} / {capacityPoints} 件位 ·{" "}
                                {open ? "已打开" : "已合上"}
                              </span>
                            </RowButton>
                          </ListRow>
                        );
                      })}
                  </div>
                )}
              </Stack>
            </SheetSection>

            {emptyCell && (
              <Stack gap="group" align="center">
                <StatePanel
                  kind="empty"
                  icon="box"
                  title={cellEmptyHint(cellContainers.length > 0)}
                  testId="cell-empty-state"
                />
                <Button
                  variant="tint"
                  size="sm"
                  testId="cell-empty-add"
                  disabled={!canWrite}
                  onClick={() =>
                    navigate(`/add?cabinet=${cabinet.id}&cell=${pickedCell.key}`)
                  }
                >
                  放入物品
                </Button>
              </Stack>
            )}

            {cellItems.length > 0 && (
              <SheetSection title="物品" aside={`${cellItems.length} 件`}>
                <div className="list-group">
                  {cellItems.map((item) => (
                    <ListRow
                      key={item.id}
                      leading={<ItemThumb item={item} size={44} />}
                      trailing={
                        <>
                          {item.quantity > 1 && <span>{`×${item.quantity}`}</span>}
                          <span className="list-row__chevron" aria-hidden="true">
                            <Icon name="chevronRight" size={15} strokeWidth={2} />
                          </span>
                        </>
                      }
                    >
                      <RowButton
                        layout="stack"
                        testId={`cell-item-${item.id}`}
                        onClick={() => openItem(item.id)}
                      >
                        <span className="list-row__title u-wrap">{item.name}</span>
                        <span className="list-row__caption">
                          {item.category}
                          {stockLabel(item) ? ` · ${stockLabel(item)}` : ""}
                          {item.containerId
                            ? ` · ${
                                containers.find(
                                  (container) => container.id === item.containerId,
                                )?.name ?? "收纳盒"
                              }`
                            : ""}
                        </span>
                      </RowButton>
                    </ListRow>
                  ))}
                </div>
              </SheetSection>
            )}
          </Stack>
        )}
      </Sheet>
    </>
  );
}
