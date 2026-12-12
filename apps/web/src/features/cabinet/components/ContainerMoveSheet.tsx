/**
 * 柜内物品列表与收纳盒移动入口。
 *
 * 列表 Sheet：搜索、按格位/收纳盒/分类分组，并提供完整的格位索引（无障碍等价视图与稳定定位）；
 * 移动选择器：使用服务端位置树选择目标格位，容量只展示、不阻止选择。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入。
 *
 * 视觉：柜内列表与格位索引视觉在 `components/surfaces/cabinet/CabinetSheets.module.css`；
 * 内容节奏只由共享布局原语提供——顶层区块之间 `Stack gap="section"`、搜索与分段
 * `Stack gap="field"`、分组之间 `Stack gap="group"`、分组标题与行、行与行之间
 * `Stack gap="field"` / `gap="tight"`；本文件不声明 margin/gap。
 */
import { Icon } from "../../../lib/icons";
import { Segmented } from "../../../components/Overlays";
import { SheetSection, Stack } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { CellMovePicker } from "./CellMovePicker";
import shared from "../../../components/surfaces/cabinet/CabinetSheets.module.css";
import type { CabinetScreenState } from "../useCabinetScreenState";

export function ContainerMoveSheet({ state }: { state: CabinetScreenState }) {
  const {
    cabinet,
    cells,
    cabinetItems,
    containers,
    listOpen,
    setListOpen,
    moveContainerId,
    setMoveContainerId,
    listQuery,
    setListQuery,
    listGroupBy,
    setListGroupBy,
    collapsedGroups,
    expandedGroups,
    activeContainer,
    openItem,
    moveActiveContainer,
    listQueryClean,
    listGroups,
    toggleListGroup,
    locationTree,
    selectCell,
    itemPathText,
  } = state;
  const movingContainer = moveContainerId
    ? containers.find((container) => container.id === moveContainerId) ?? activeContainer
    : activeContainer;

  return (
    <>
      <Sheet
        open={listOpen}
        onClose={() => setListOpen(false)}
        title="柜内物品"
        subtitle={`${cabinet.name} · ${cabinetItems.length} 件 · 搜索与分组`}
        detent="large"
      >
        <Stack gap="section" data-testid="cabinet-list-sheet">
          <Stack gap="field">
            <input
              className={`form-input ${shared.cabinetSearch}`}
              value={listQuery}
              onChange={(event) => setListQuery(event.target.value)}
              placeholder="搜索名称、分类、标签或收纳盒"
              aria-label="搜索柜内物品"
            />
            <Segmented
              ariaLabel="柜内物品分组方式"
              value={listGroupBy}
              onChange={setListGroupBy}
              options={[
                { value: "cell", label: "按格位" },
                { value: "container", label: "按收纳盒" },
                { value: "category", label: "按分类" },
              ]}
            />
          </Stack>

          <SheetSection title="格位索引" aside={`${cells.length} 个格位`}>
            <Stack direction="horizontal" gap="field" wrap data-testid="cabinet-cell-index">
              {cells.map((cell) => {
                const over = cell.capacity.over > 0;
                return (
                  <button
                    key={cell.key}
                    className="chip"
                    aria-pressed={over}
                    data-testid={`cabinet-cell-${cell.key}`}
                    data-over={over ? "1" : "0"}
                    onClick={() => {
                      selectCell(cell.key);
                      setListOpen(false);
                    }}
                  >
                    {cell.label}
                    <span className={shared.chipState}>
                      {cell.capacity.usedPoints}/{cell.capacity.capacityPoints}
                    </span>
                  </button>
                );
              })}
            </Stack>
          </SheetSection>

          {listGroups.length === 0 ? (
            <Stack gap="field" align="center" className={shared.cellEmpty}>
              <Icon name="search" size={24} strokeWidth={1.6} />
              <span>{listQueryClean ? "没有匹配的物品" : "这个柜子还没有物品"}</span>
            </Stack>
          ) : (
            <Stack gap="group">
              {listGroups.map((group) => {
                const collapsed = collapsedGroups.includes(group.key);
                const expanded = expandedGroups.includes(group.key);
                const shown = expanded ? group.items : group.items.slice(0, 12);
                return (
                  <Stack key={group.key} gap="field" className={shared.cabinetListGroup}>
                    <button
                      className={shared.cabinetListLabel}
                      data-testid={`cabinet-list-group-${group.key}`}
                      onClick={() => toggleListGroup(group.key, "collapsed")}
                    >
                      <span>{group.label}</span>
                      <Stack as="span" direction="horizontal" gap="tight" align="center">
                        {group.items.length} 件
                        <Icon
                          name={collapsed ? "chevronDown" : "chevronUp"}
                          size={12}
                          strokeWidth={2.2}
                        />
                      </Stack>
                    </button>
                    {!collapsed && (
                      <Stack gap="tight">
                        {shown.map((item) => (
                          <button
                            key={item.id}
                            className={`list-row list-row--tap ${shared.cabinetListRow}`}
                            onClick={() => openItem(item.id)}
                          >
                            <span className="list-row__icon">
                              <Icon name="box" size={16} strokeWidth={1.8} />
                            </span>
                            <span className="list-row__body">
                              <span className="list-row__title">
                                {item.name}
                                {item.quantity > 1 && (
                                  <span className={shared.cellItemQty}>×{item.quantity}</span>
                                )}
                              </span>
                              <span className="list-row__caption">
                                {item.category}
                                {item.containerId
                                  ? ` · ${containers.find((entry) => entry.id === item.containerId)?.name ?? "收纳盒"}`
                                  : ""}
                              </span>
                              <span
                                className="list-row__caption"
                                data-testid="cabinet-list-item-location"
                              >
                                {itemPathText(item)}
                              </span>
                            </span>
                            <span className="list-row__chevron">
                              <Icon name="chevronRight" size={15} strokeWidth={2} />
                            </span>
                          </button>
                        ))}
                        {group.items.length > 12 && (
                          <button
                            className={shared.cabinetListMore}
                            onClick={() => toggleListGroup(group.key, "expanded")}
                          >
                            {expanded ? "收起" : `显示其余 ${group.items.length - 12} 件`}
                          </button>
                        )}
                      </Stack>
                    )}
                  </Stack>
                );
              })}
            </Stack>
          )}
        </Stack>
      </Sheet>

      <CellMovePicker
        open={Boolean(moveContainerId)}
        onClose={() => setMoveContainerId(null)}
        tree={locationTree}
        currentCellKey={movingContainer?.cellKey ?? null}
        movingContainer={movingContainer}
        onSelect={(cellKey) => void moveActiveContainer(cellKey)}
      />
    </>
  );
}
