/**
 * 柜内物品列表与收纳盒移动入口。
 *
 * 列表 Sheet：搜索、按格位/收纳盒/分类分组，并提供完整的格位索引（无障碍等价视图与稳定定位）；
 * 移动选择器：使用服务端位置树选择目标格位，容量只展示、不阻止选择。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入。
 *
 * 视觉：搜索使用共享 `SearchField`，格位索引用共享 `Chip`，分组/物品行使用共享
 * `ListRow` + `RowButton`；本文件不声明私有视觉类与内联样式。
 */
import { SearchField } from "../../../components/fields";
import { Chip, ListRow, Segmented, SheetSection, Stack, StatePanel } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { LinkButton, RowButton } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { CellMovePicker } from "./CellMovePicker";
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
          <Stack gap="group">
            <SearchField
              label="搜索柜内物品"
              value={listQuery}
              onChange={setListQuery}
              placeholder="搜索名称、分类、标签或收纳盒"
              testId="cabinet-list-search"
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
                  <Chip
                    key={cell.key}
                    testId={`cabinet-cell-${cell.key}`}
                    title={over ? "已超出配置容量" : undefined}
                    onClick={() => {
                      selectCell(cell.key);
                      setListOpen(false);
                    }}
                  >
                    {cell.label} · {cell.capacity.usedPoints}/{cell.capacity.capacityPoints}
                    {over ? " · 超出" : ""}
                  </Chip>
                );
              })}
            </Stack>
          </SheetSection>

          {listGroups.length === 0 ? (
            <StatePanel
              kind="empty"
              icon="search"
              title={listQueryClean ? "没有匹配的物品" : "这个柜子还没有物品"}
              testId="cabinet-list-empty"
            />
          ) : (
            <Stack gap="section">
              {listGroups.map((group) => {
                const collapsed = collapsedGroups.includes(group.key);
                const expanded = expandedGroups.includes(group.key);
                const shown = expanded ? group.items : group.items.slice(0, 12);
                return (
                  <Stack key={group.key} gap="field">
                    <div className="list-group">
                      <ListRow
                        leading={
                          <span className="list-row__icon" aria-hidden="true">
                            <Icon name="layers" size={16} strokeWidth={1.9} />
                          </span>
                        }
                        trailing={
                          <span className="list-row__chevron" aria-hidden="true">
                            <Icon
                              name={collapsed ? "chevronDown" : "chevronUp"}
                              size={14}
                              strokeWidth={2.2}
                            />
                          </span>
                        }
                      >
                        <RowButton
                          layout="stack"
                          testId={`cabinet-list-group-${group.key}`}
                          onClick={() => toggleListGroup(group.key, "collapsed")}
                        >
                          <span className="list-row__title">{group.label}</span>
                          <span className="list-row__caption">{group.items.length} 件</span>
                        </RowButton>
                      </ListRow>
                      {!collapsed &&
                        shown.map((item) => (
                          <ListRow
                            key={item.id}
                            leading={
                              <span className="list-row__icon" aria-hidden="true">
                                <Icon name="box" size={16} strokeWidth={1.8} />
                              </span>
                            }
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
                              testId={`cabinet-list-item-${item.id}`}
                              onClick={() => openItem(item.id)}
                            >
                              <span className="list-row__title u-wrap">{item.name}</span>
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
                            </RowButton>
                          </ListRow>
                        ))}
                    </div>
                    {!collapsed && group.items.length > 12 && (
                      <LinkButton
                        onClick={() => toggleListGroup(group.key, "expanded")}
                        testId={`cabinet-list-more-${group.key}`}
                      >
                        {expanded ? "收起" : `显示其余 ${group.items.length - 12} 件`}
                      </LinkButton>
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
