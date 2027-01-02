/**
 * 位置选择器内容区：待归位 / 最近位置 / 房间 → 柜体 → 格位 → 收纳盒 → 子盒 / 搜索。
 *
 * 职责：把服务端位置树呈现为稳定的五级层级，并允许用完整路径搜索跨级选择；
 * 子盒紧随父盒展示，仍以容器 id 作为目标；
 * 只产出选择结果，提交按钮与错误反馈由调用方（移动 Sheet / 添加页）承担，
 * 因此单个 Sheet 底部只有一个确认按钮，不会在列表里散落即时提交动作。
 *
 * 约束：
 * - 容量只展示不裁决（ADR-131）；「件位已满」不阻止选择；
 * - 位置树加载中不误报空态；位置树为空时同时引导建柜与加收纳盒；
 * - 最近位置来自本地记忆，失效目标在渲染前已按当前树过滤。
 */
import { Fragment, useMemo, useState, type ReactNode } from "react";
import type { LocationTreeResponse } from "@guiwei/shared";

import { SearchField } from "../../../components/GlassSearch";
import { Button } from "../../../components/ui/Button";
import placementStyles from "../../../components/surfaces/placement/PlacementPicker.module.css";
import { Icon } from "../../../lib/icons";
import {
  EMPTY_CONTAINER_ACTION,
  EMPTY_PLACEMENT_ACTION,
  EMPTY_PLACEMENT_TITLE,
  filterPlacementTargets,
  flattenPlacementTargets,
  hasPlacementTargets,
  isInboxSelection,
  placementSelectionKey,
  placementSelectionLabel,
  placementTargetKey,
  type PlacementSelection,
  type PlacementTargetOption,
} from "../model";
import { readRecentPlacementKeys, recentPlacementOptions } from "../recent";

/** 单个目标行。 */
function TargetRow({
  option,
  selected,
  current,
  disabled,
  onClick,
  testId,
}: {
  option: PlacementTargetOption;
  selected: boolean;
  current: boolean;
  disabled: boolean;
  onClick: () => void;
  testId: string;
}): ReactNode {
  return (
    <button
      type="button"
      className={placementStyles.row}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      data-path={option.path}
      aria-pressed={selected}
    >
      <span className={placementStyles.rowIcon} aria-hidden="true">
        <Icon name={option.kind === "container" ? "box" : "layers"} size={16} strokeWidth={1.9} />
      </span>
      <span className={placementStyles.rowBody}>
        <span className={placementStyles.rowTitle}>
          {option.kind === "container" ? option.containerName : option.cellLabel}
          {current && <span className={placementStyles.rowCurrent}>当前</span>}
        </span>
        <span className={placementStyles.rowCaption}>
          {option.kind === "container"
            ? `${
                option.parentContainerName
                  ? `${option.roomName} / ${option.cabinetName} / ${option.cellLabel} / ${option.parentContainerName}`
                  : `${option.roomName} / ${option.cabinetName} / ${option.cellLabel}`
              } · ${option.capacityText}`
            : `${option.roomName} / ${option.cabinetName} · ${option.capacityText} · ${option.itemCount} 件物品`}
        </span>
      </span>
      {selected ? (
        <Icon name="check" size={16} strokeWidth={2.4} />
      ) : (
        <Icon name="chevronRight" size={15} strokeWidth={2} />
      )}
    </button>
  );
}

export interface PlacementPickerProps {
  tree: LocationTreeResponse | undefined;
  /** 位置树首次加载中。 */
  loading?: boolean;
  /** 位置树读取失败（仍可从待归位开始）。 */
  error?: boolean;
  /** 当前选择；null 表示尚未选择。 */
  selected: PlacementSelection | null;
  onSelect: (selection: PlacementSelection) => void;
  /** 物品当前位置，用于在列表里标记「当前」。 */
  current?: PlacementSelection | null;
  disabled?: boolean;
  /** 空位置树时的新建柜子行动。 */
  onCreateCabinet?: () => void;
  /** 空位置树/缺少收纳盒时的空间页行动。 */
  onCreateContainer?: () => void;
  /** 紧贴 Sheet 底部操作区（添加页位置 Sheet）：去掉内容底部留白。 */
  flush?: boolean;
  /** testid 前缀，保持各页面选择器稳定（如 `inbox-move`）。 */
  testIdPrefix: string;
}

/** 位置选择器（内容区）。 */
export function PlacementPicker({
  tree,
  loading = false,
  error = false,
  selected,
  onSelect,
  current = null,
  disabled = false,
  onCreateCabinet,
  onCreateContainer,
  flush = false,
  testIdPrefix,
}: PlacementPickerProps): ReactNode {
  const [query, setQuery] = useState("");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [cabinetId, setCabinetId] = useState<string | null>(null);
  const [cellKey, setCellKey] = useState<string | null>(null);
  const recentKeys = useMemo(() => readRecentPlacementKeys(), []);

  const options = useMemo(() => flattenPlacementTargets(tree), [tree]);
  const recent = useMemo(() => recentPlacementOptions(options, recentKeys), [options, recentKeys]);
  const searchResults = useMemo(() => filterPlacementTargets(options, query), [options, query]);
  const selectedLabel = selected ? placementSelectionLabel(selected, tree) : null;
  const currentKey = current ? placementSelectionKey(current) : null;

  const room = tree?.rooms.find((entry) => entry.id === roomId) ?? null;
  const cabinet = room?.cabinets.find((entry) => entry.id === cabinetId) ?? null;
  const cell = cabinet?.cells.find((entry) => entry.key === cellKey) ?? null;

  const pick = (selection: PlacementSelection) => {
    onSelect(selection);
  };

  const resetTrail = () => {
    setRoomId(null);
    setCabinetId(null);
    setCellKey(null);
  };

  const inboxSelected = selected !== null && isInboxSelection(selected);

  return (
    <div
      className={`${placementStyles.picker}${flush ? ` ${placementStyles.pickerFlush}` : ""}`}
      data-testid={`${testIdPrefix}-picker`}
    >
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder="搜索房间、柜子、格位、收纳盒或子盒"
        testId={`${testIdPrefix}-search`}
        autoFocus={false}
      />

      <button
        type="button"
        className={`${placementStyles.row} ${placementStyles.rowInbox}`}
        onClick={() => pick({ inbox: true })}
        disabled={disabled}
        aria-pressed={inboxSelected}
        data-testid={`${testIdPrefix}-inbox`}
      >
        <span className={placementStyles.rowIcon} aria-hidden="true">
          <Icon name="box" size={16} strokeWidth={1.9} />
        </span>
        <span className={placementStyles.rowBody}>
          <span className={placementStyles.rowTitle}>
            待归位
            {currentKey === "inbox" && <span className={placementStyles.rowCurrent}>当前</span>}
          </span>
          <span className={placementStyles.rowCaption}>清空位置，稍后在待归位页统一整理</span>
        </span>
        {inboxSelected ? (
          <Icon name="check" size={16} strokeWidth={2.4} />
        ) : (
          <Icon name="chevronRight" size={15} strokeWidth={2} />
        )}
      </button>

      {loading && !tree && (
        <p className={placementStyles.loading} data-testid={`${testIdPrefix}-loading`}>
          正在读取位置…
        </p>
      )}
      {error && !tree && (
        <div className={placementStyles.error} role="status" data-testid={`${testIdPrefix}-load-error`}>
          <Icon name="shield" size={14} strokeWidth={2} />
          <span>位置读取失败：可以先把物品放进待归位，恢复网络后再归位。</span>
        </div>
      )}
      {!tree && !loading && !error && (
        <div className={placementStyles.error} role="status" data-testid={`${testIdPrefix}-no-tree`}>
          <Icon name="clock" size={14} strokeWidth={2} />
          <span>位置暂时不可用：可以先把物品放进待归位，稍后再安排位置。</span>
        </div>
      )}

      {tree && !hasPlacementTargets(tree) ? (
        <section className={placementStyles.empty} data-testid={`${testIdPrefix}-empty`}>
          <p className={placementStyles.emptyText}>{EMPTY_PLACEMENT_TITLE}</p>
          <div className={placementStyles.emptyActions}>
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
            {onCreateContainer && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onCreateContainer}
                testId={`${testIdPrefix}-empty-create-container`}
              >
                {EMPTY_CONTAINER_ACTION}
              </Button>
            )}
          </div>
          <p className={placementStyles.emptyHint}>
            也可以先「待归位」，录入完成后再统一安排位置。
          </p>
        </section>
      ) : tree ? (
        query.trim() ? (
          <section className={placementStyles.results} data-testid={`${testIdPrefix}-results`}>
            <p className={placementStyles.sectionTitle} role="status">
              {searchResults.length > 0
                ? `找到 ${searchResults.length} 个位置`
                : "没有匹配的位置，换个关键词试试。"}
            </p>
            {searchResults.map((option) => (
              <TargetRow
                key={placementTargetKey(option.target)}
                option={option}
                selected={
                  selected !== null &&
                  placementSelectionKey(selected) === placementTargetKey(option.target)
                }
                current={currentKey === placementTargetKey(option.target)}
                disabled={disabled}
                onClick={() => pick(option.target)}
                testId={`${testIdPrefix}-result-${option.kind}-${
                  option.containerId ?? option.cellKey
                }`}
              />
            ))}
          </section>
        ) : (
          <>
            {selectedLabel && !inboxSelected && (
              <div className={placementStyles.selected} data-testid={`${testIdPrefix}-selected`}>
                <span className={placementStyles.selectedLabel}>已选择</span>
                <span className={placementStyles.selectedPath}>{selectedLabel}</span>
              </div>
            )}

            {!room && recent.length > 0 && (
              <section className={placementStyles.recent} data-testid={`${testIdPrefix}-recent`}>
                <p className={placementStyles.sectionTitle}>最近位置</p>
                {recent.map((option) => (
                  <TargetRow
                    key={`recent-${placementTargetKey(option.target)}`}
                    option={option}
                    selected={
                      selected !== null &&
                      placementSelectionKey(selected) === placementTargetKey(option.target)
                    }
                    current={currentKey === placementTargetKey(option.target)}
                    disabled={disabled}
                    onClick={() => pick(option.target)}
                    testId={`${testIdPrefix}-recent-${placementTargetKey(option.target)}`}
                  />
                ))}
              </section>
            )}

            {room && (
              <nav
                className={placementStyles.trail}
                aria-label="位置层级"
                data-testid={`${testIdPrefix}-trail`}
              >
                <button type="button" onClick={resetTrail} disabled={disabled}>
                  全部位置
                </button>
                <Icon name="chevronRight" size={11} strokeWidth={2.2} />
                <button
                  type="button"
                  onClick={() => {
                    setCabinetId(null);
                    setCellKey(null);
                  }}
                  disabled={disabled}
                >
                  {room.name}
                </button>
                {cabinet && (
                  <>
                    <Icon name="chevronRight" size={11} strokeWidth={2.2} />
                    <button type="button" onClick={() => setCellKey(null)} disabled={disabled}>
                      {cabinet.name}
                    </button>
                  </>
                )}
                {cell && (
                  <>
                    <Icon name="chevronRight" size={11} strokeWidth={2.2} />
                    <span className={placementStyles.trailCurrent}>{cell.label}</span>
                  </>
                )}
              </nav>
            )}

            {!room && (
              <section className={placementStyles.step} data-testid={`${testIdPrefix}-rooms`}>
                {tree.rooms.length === 0 && (
                  <p className={placementStyles.emptyText}>还没有房间。先新建房间与柜子。</p>
                )}
                {tree.rooms.map((entry) => {
                  const cellCount = entry.cabinets.reduce(
                    (total, item) => total + item.cells.length,
                    0,
                  );
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={placementStyles.row}
                      disabled={disabled}
                      onClick={() => {
                        setRoomId(entry.id);
                        setCabinetId(null);
                        setCellKey(null);
                      }}
                      data-testid={`${testIdPrefix}-room-${entry.id}`}
                    >
                      <span className={placementStyles.rowIcon} aria-hidden="true">
                        <Icon name="door" size={16} strokeWidth={1.9} />
                      </span>
                      <span className={placementStyles.rowBody}>
                        <span className={placementStyles.rowTitle}>{entry.name}</span>
                        <span className={placementStyles.rowCaption}>
                          {entry.cabinets.length} 个柜子 · {cellCount} 个格位
                        </span>
                      </span>
                      <Icon name="chevronRight" size={15} strokeWidth={2} />
                    </button>
                  );
                })}
              </section>
            )}

            {room && !cabinet && (
              <section className={placementStyles.step} data-testid={`${testIdPrefix}-cabinets`}>
                {room.cabinets.length === 0 && (
                  <p className={placementStyles.emptyText}>这个房间还没有柜子。</p>
                )}
                {room.cabinets.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={placementStyles.row}
                    disabled={disabled}
                    onClick={() => {
                      setCabinetId(entry.id);
                      setCellKey(null);
                    }}
                    data-testid={`${testIdPrefix}-cabinet-${entry.id}`}
                  >
                    <span className={placementStyles.rowIcon} aria-hidden="true">
                      <Icon name="box" size={16} strokeWidth={1.9} />
                    </span>
                    <span className={placementStyles.rowBody}>
                      <span className={placementStyles.rowTitle}>{entry.name}</span>
                      <span className={placementStyles.rowCaption}>{entry.cells.length} 个格位</span>
                    </span>
                    <Icon name="chevronRight" size={15} strokeWidth={2} />
                  </button>
                ))}
              </section>
            )}

            {cabinet && !cell && (
              <section className={placementStyles.step} data-testid={`${testIdPrefix}-cells`}>
                {cabinet.cells.length === 0 && (
                  <p className={placementStyles.emptyText}>这个柜子还没有格位。</p>
                )}
                {cabinet.cells.map((entry) => {
                  const option = options.find(
                    (item) => item.kind === "cell" && item.cellKey === entry.key,
                  );
                  if (!option) return null;
                  return (
                    <TargetRow
                      key={entry.key}
                      option={option}
                      selected={
                        selected !== null &&
                        placementSelectionKey(selected) === placementTargetKey(option.target)
                      }
                      current={currentKey === placementTargetKey(option.target)}
                      disabled={disabled}
                      onClick={() => {
                        setCellKey(entry.key);
                        pick({ cellKey: entry.key });
                      }}
                      testId={`${testIdPrefix}-cell-${entry.key}`}
                    />
                  );
                })}
              </section>
            )}

            {cell && (
              <section className={placementStyles.step} data-testid={`${testIdPrefix}-containers`}>
                <button
                  type="button"
                  className={placementStyles.back}
                  onClick={() => setCellKey(null)}
                  disabled={disabled}
                  data-testid={`${testIdPrefix}-back-cells`}
                >
                  <Icon name="chevronLeft" size={14} strokeWidth={2} />
                  返回格位列表
                </button>
                <button
                  type="button"
                  className={placementStyles.row}
                  onClick={() => pick({ cellKey: cell.key })}
                  disabled={disabled}
                  aria-pressed={
                    selected !== null && "cellKey" in selected && selected.cellKey === cell.key
                  }
                  data-testid={`${testIdPrefix}-direct-cell`}
                >
                  <span className={placementStyles.rowIcon} aria-hidden="true">
                    <Icon name="layers" size={16} strokeWidth={1.9} />
                  </span>
                  <span className={placementStyles.rowBody}>
                    <span className={placementStyles.rowTitle}>直接放在格位里</span>
                    <span className={placementStyles.rowCaption}>
                      {cell.label} · 不经过收纳盒
                    </span>
                  </span>
                  {selected !== null && "cellKey" in selected && selected.cellKey === cell.key && (
                    <Icon name="check" size={16} strokeWidth={2.4} />
                  )}
                </button>
                {cell.containers.length === 0 && (
                  <div className={`${placementStyles.empty} ${placementStyles.emptyInline}`}>
                    <p className={placementStyles.emptyText}>
                      这个格位还没有收纳盒，可以直接放在格位里。
                    </p>
                    {onCreateContainer && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={onCreateContainer}
                        testId={`${testIdPrefix}-create-container`}
                      >
                        {EMPTY_CONTAINER_ACTION}
                      </Button>
                    )}
                  </div>
                )}
                {cell.containers.map((container) => {
                  const option = options.find(
                    (item) => item.kind === "container" && item.containerId === container.id,
                  );
                  if (!option) return null;
                  return (
                    <Fragment key={container.id}>
                      <TargetRow
                        option={option}
                        selected={
                          selected !== null &&
                          placementSelectionKey(selected) === placementTargetKey(option.target)
                        }
                        current={currentKey === placementTargetKey(option.target)}
                        disabled={disabled}
                        onClick={() => pick(option.target)}
                        testId={`${testIdPrefix}-container-${container.id}`}
                      />
                      {container.children.length > 0 && (
                        <div
                          className={placementStyles.children}
                          data-testid={`${testIdPrefix}-children-${container.id}`}
                        >
                          {container.children.map((child) => {
                            const childOption = options.find(
                              (item) =>
                                item.kind === "container" && item.containerId === child.id,
                            );
                            if (!childOption) return null;
                            return (
                              <TargetRow
                                key={child.id}
                                option={childOption}
                                selected={
                                  selected !== null &&
                                  placementSelectionKey(selected) ===
                                    placementTargetKey(childOption.target)
                                }
                                current={currentKey === placementTargetKey(childOption.target)}
                                disabled={disabled}
                                onClick={() => pick(childOption.target)}
                                testId={`${testIdPrefix}-container-${child.id}`}
                              />
                            );
                          })}
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </section>
            )}
          </>
        )
      ) : null}
    </div>
  );
}
