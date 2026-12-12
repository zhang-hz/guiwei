/**
 * 共享桌面数据表：管理台与后续 PC 视图共用的列表渲染层。
 *
 * 约束：
 * - 只负责渲染与交互事件转发（选择、活跃行、排序、右键、打开），不持有业务状态；
 *   筛选/排序/选中集合由视图持有并由 props 驱动，避免表格成为第二套状态源。
 * - 表头固定且与表体横向同步：表体是唯一横向滚动容器（`overflow-x:auto`），
 *   表头用裁剪层 + 平移跟随，这样表头可以 `position:sticky` 吸附在管理台唯一纵向滚动根上，
 *   又不会让页面出现第二个纵向滚动条。
 * - 行高只由 `density` 或 `<html data-admin-density>` 决定；列宽只由列定义决定，两者互不影响。
 *   列宽策略由 `sizing` 表达：`content` 按内容宽并用 `maxWidth` 收口短字段，`fill`/缺省自动列
 *   吃剩余宽度；行标题列的主操作 tone 由列定义的 `titleTone` 配置，组件不猜测业务语义。
 * - 行使用 div + ARIA table 语义而不是原生 `<table>`：原生 table 在「粘性表头 + 列宽 + 行密度」
 *   三者同时成立时需要额外 fixed 布局技巧，div 网格更可控；语义通过 role 补齐。
 * - 窄档隐藏仅用于 `priority: "low"` 列（设计契约：分类/更新时间在 <1440 并入副行），
 *   隐藏只影响渲染，不改变视图的筛选与排序状态。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { Icon } from "../../lib/icons";
import { Button } from "../ui";
import { EmptyState } from "../Bits";
import styles from "./DataTable.module.css";

/** 行密度档位；行高 34 / 44 / 54 由样式表消费。 */
export type DataTableDensity = "compact" | "standard" | "comfortable";

/** 列对齐。 */
export type DataTableAlign = "left" | "center" | "right";

/**
 * 列宽策略。
 *
 * - `fixed`：使用列定义里的 `width`（px 或原样 CSS 轨道）；
 * - `content`：按内容宽排布并用 `maxWidth` 收口（状态列 ≤120 这类短字段）；
 * - `fill`：吃掉剩余宽度（主列/名称列）；
 * - 缺省：保持既有行为——有 `width` 用显式宽度，否则按 `minWidth` 吃剩余宽度。
 */
export type DataTableColumnSizing = "fixed" | "content" | "fill";

/** 行标题列主操作的语义 tone；由列配置，视图不再为同一语义各写强调类。 */
export type DataTableTitleTone = "default" | "primary" | "danger";

/** 表格列定义。 */
export interface DataTableColumn<T> {
  /** 列标识；排序回调与 `data-col` 定位用。 */
  id: string;
  /** 表头文案；选择列传空串。 */
  header: string;
  /** 列宽：数字按 px；字符串原样写入 grid-template-columns。 */
  width?: number | string;
  /** 自动列的最小宽度（px）。 */
  minWidth?: number;
  /** 列宽策略；缺省时按 width/minWidth 保持既有行为。 */
  sizing?: DataTableColumnSizing;
  /** `sizing:"content"` 时的最大宽度（px）；状态类短字段建议 ≤120。 */
  maxWidth?: number;
  /**
   * 行标题列的主操作 tone：提供即标记该列为行标题，`default` 加粗、`primary` 强调色、
   * `danger` 破坏性主操作。不提供时单元格保持普通 Table cell 角色。
   */
  titleTone?: DataTableTitleTone;
  /** 对齐方式；数字列建议 right。 */
  align?: DataTableAlign;
  /** 服务端排序白名单内的列才传 true，避免假排序。 */
  sortable?: boolean;
  /** 窄档（<1440）隐藏的低优先列。 */
  priority?: "low";
  /**
   * 固定到表格右侧（横向滚动时始终可见）。
   *
   * 只允许最后一列（行内动作列）声明；窄档不会隐藏固定列，因为「当前行能做什么」
   * 比「更多描述」更重要。固定列的宽度必须显式（number）或在列定义给 `minWidth`，
   * 表头用同宽覆盖层保持对齐，避免横向滚动时操作列被裁掉。
   */
  pin?: "right";
  /** 单元格渲染器；视图在这里组合徽标/进度条等共享原语。 */
  render: (row: T) => ReactNode;
  /** 单元格附加类名。 */
  className?: string;
}

/** 排序状态；`dir` 只表达服务端排序方向。 */
export interface DataTableSort {
  id: string;
  dir: "asc" | "desc";
}

/** 行事件携带的修饰键（Shift 范围选择 / Ctrl-⌘ 追加选择）。 */
export interface DataTableModifiers {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}

/** 行右键位置（视口坐标，视图据此摆放菜单）。 */
export interface DataTableMenuPosition {
  x: number;
  y: number;
}

/** 数据表属性。 */
export interface DataTableProps<T> {
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** 省略时跟随 `<html data-admin-density>` 全局偏好。 */
  density?: DataTableDensity;
  /** 是否渲染选择列；其余视图不传即可得到只读表格。 */
  selectable?: boolean;
  selectedIds?: ReadonlySet<string>;
  activeId?: string | null;
  /** 已加载行是否全部选中（表头三态框）。 */
  allSelected?: boolean;
  onToggleAll?: () => void;
  sort?: DataTableSort | null;
  onSortChange?: (columnId: string) => void;
  onRowClick?: (row: T, event: MouseEvent<HTMLElement>) => void;
  onRowToggle?: (row: T, modifiers: DataTableModifiers) => void;
  /** 行打开（Enter / 双击的默认动作）。 */
  onRowOpen?: (row: T) => void;
  /** 双击专用动作；不传时回退到 `onRowOpen`（如双击编辑、单击打开详情）。 */
  onRowDoubleClick?: (row: T) => void;
  onRowContextMenu?: (row: T, position: DataTableMenuPosition) => void;
  loading?: boolean;
  /** 空态节点；不传使用共享 EmptyState 的默认文案。 */
  empty?: ReactNode;
  /** 表格底部插槽（通常放 Pager 或「加载更多」）。 */
  footer?: ReactNode;
  /** 表格根锚点；默认 `admin-table`。 */
  testId?: string;
  ariaLabel?: string;
  /** 行锚点前缀；默认 `admin-row` → `admin-row-<key>`。 */
  rowTestIdPrefix?: string;
  /** 行可读名（复选框 aria-label）；缺省用 rowKey。 */
  rowLabel?: (row: T) => string;
  rowClassName?: (row: T) => string | undefined;
  /** 表格最小宽度（px）；低于它触发容器内横向滚动。 */
  minWidth?: number;
  /** 加载态骨架行数。 */
  skeletonRows?: number;
  /**
   * `priority:"low"` 列的显示断点（px）。默认 1440；
   * 成员表在 1366+ 就要显示 6 列，因此显式传入 1366。
   */
  wideMinWidth?: number;
}

/** 视口媒体查询；jsdom 等无 matchMedia 环境按命中处理，避免测试渲染抖动。 */
function useMediaMatch(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [query]);

  return matches;
}

/**
 * 固定列宽度（px 字符串）。
 *
 * 固定列必须显式定宽：真实列在网格里若用 `minmax(...,1fr)` 会被拉宽，
 * 而右侧覆盖层按名义宽度定位，二者错位会出现第二个「操作」表头。
 *
 * @param column 固定列定义。
 * @returns CSS 宽度字符串；缺省回退 `minWidth` 或 140px。
 */
function pinnedColumnWidth<T>(column: DataTableColumn<T> | null): string {
  if (column === null) return "140px";
  if (typeof column.width === "number") return `${column.width}px`;
  if (typeof column.width === "string") return column.width;
  if (column.sizing === "content" && typeof column.maxWidth === "number") {
    return `${column.maxWidth}px`;
  }
  return `${column.minWidth ?? 140}px`;
}

/**
 * 单列网格轨道。
 *
 * `content` 用 `fit-content(N)` 收口短字段，不参与剩余宽度分配；`fill` 与缺省自动列
 * 用 `minmax(min, 1fr)` 吃剩余宽度。保持缺省分支与既有实现一致，避免其他管理台表格列宽回归。
 */
function columnTrack<T>(column: DataTableColumn<T>): string {
  if (column.pin === "right") return pinnedColumnWidth(column);
  if (column.sizing === "content") {
    return `fit-content(${column.maxWidth ?? column.minWidth ?? 200}px)`;
  }
  if (column.sizing === "fill") {
    return `minmax(${column.minWidth ?? 140}px, 1fr)`;
  }
  if (column.sizing === "fixed") {
    if (typeof column.width === "number") return `${column.width}px`;
    if (typeof column.width === "string") return column.width;
    return `${column.minWidth ?? 140}px`;
  }
  if (typeof column.width === "number") return `${column.width}px`;
  if (typeof column.width === "string") return column.width;
  return `minmax(${column.minWidth ?? 140}px, 1fr)`;
}

/** 网格模板：选择列固定 36px；固定列用显式宽度；其余按列定义宽度自动分配。 */
function buildGridTemplate<T>(
  columns: readonly DataTableColumn<T>[],
  selectable: boolean,
): string {
  const parts: string[] = [];
  if (selectable) parts.push("36px");
  for (const column of columns) parts.push(columnTrack(column));
  return parts.join(" ");
}

function ariaSortOf<T>(
  column: DataTableColumn<T>,
  sort: DataTableSort | null | undefined,
): "ascending" | "descending" | "none" | undefined {
  if (!column.sortable) return undefined;
  if (!sort || sort.id !== column.id) return "none";
  return sort.dir === "asc" ? "ascending" : "descending";
}

function modifierState(event: {
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
}): DataTableModifiers {
  return {
    shiftKey: Boolean(event.shiftKey),
    metaKey: Boolean(event.metaKey),
    ctrlKey: Boolean(event.ctrlKey),
  };
}

/** 排序图标：激活列显示方向，其余显示双向箭头。 */
function SortGlyph({ state }: { state: "ascending" | "descending" | "none" | undefined }) {
  const name = state === "ascending" ? "chevronUp" : state === "descending" ? "chevronDown" : "chevronExpand";
  return <Icon name={name} size={11} strokeWidth={2} className={styles.sortGlyph} />;
}

/**
 * 管理台/桌面视图数据表。
 *
 * 键盘：行内 Enter 打开（`onRowOpen`）、Space 勾选（`onRowToggle`）、Shift+F10 打开右键菜单；
 * J/K 等全局快捷键由管理台 runtime 驱动 activeId，表格只负责把 active 行滚动可见。
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  density,
  selectable = false,
  selectedIds,
  activeId,
  allSelected = false,
  onToggleAll,
  sort,
  onSortChange,
  onRowClick,
  onRowToggle,
  onRowOpen,
  onRowDoubleClick,
  onRowContextMenu,
  loading = false,
  empty,
  footer,
  testId = "admin-table",
  ariaLabel = "数据表格",
  rowTestIdPrefix = "admin-row",
  rowLabel,
  rowClassName,
  minWidth = 720,
  skeletonRows = 8,
  wideMinWidth = 1440,
}: DataTableProps<T>) {
  const wide = useMediaMatch(`(min-width: ${wideMinWidth}px)`);
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const headInnerRef = useRef<HTMLDivElement>(null);
  const headerCheckRef = useRef<HTMLInputElement>(null);

  const visibleColumns = useMemo(
    () => columns.filter((column) => column.priority !== "low" || wide),
    [columns, wide],
  );
  const gridStyle = useMemo<CSSProperties>(
    () => ({ gridTemplateColumns: buildGridTemplate(visibleColumns, selectable) }),
    [selectable, visibleColumns],
  );
  const columnCount = visibleColumns.length + (selectable ? 1 : 0);
  const pinnedColumn = useMemo(
    () => visibleColumns.find((column) => column.pin === "right") ?? null,
    [visibleColumns],
  );
  /** 固定列宽度与网格模板同源（唯一计算函数），保证真实列与覆盖层完全重合。 */
  const pinnedWidth = pinnedColumnWidth(pinnedColumn);

  const partiallySelected =
    selectable &&
    !allSelected &&
    rows.some((row) => selectedIds?.has(rowKey(row)) ?? false);

  useEffect(() => {
    if (headerCheckRef.current) headerCheckRef.current.indeterminate = partiallySelected;
  }, [partiallySelected]);

  // 活跃行滚动可见并把焦点留在表格内；输入框聚焦时不抢焦点（避免打断搜索输入）。
  useEffect(() => {
    if (!activeId) return;
    const root = rootRef.current;
    if (!root) return;
    let node: HTMLElement | null = null;
    for (const candidate of root.querySelectorAll<HTMLElement>("[data-row-id]")) {
      if (candidate.dataset.rowId === activeId) {
        node = candidate;
        break;
      }
    }
    if (!node) return;
    if (typeof node.scrollIntoView === "function") node.scrollIntoView({ block: "nearest" });
    const focused = document.activeElement;
    const editing =
      focused instanceof HTMLElement &&
      (focused.tagName === "INPUT" ||
        focused.tagName === "TEXTAREA" ||
        focused.tagName === "SELECT" ||
        focused.isContentEditable);
    if (!editing) node.focus({ preventScroll: true });
  }, [activeId, rows.length]);

  /**
   * 横向滚动状态：
   * - `overflowing`：表格是否需要容器内横滚（决定固定列视觉表头的唯一来源）；
   * - `hintVisible`：有溢出且未滚到最右时显示「向右滑动」提示。
   *
   * 固定列在表体里 sticky 在右侧，而表头是被 transform 平移的裁剪层，无法 sticky；
   * 因此表头用同宽覆盖层对齐。无溢出时真实表头与覆盖层完全重合（视觉上是同一个表头）；
   * 有溢出时真实表头会随平移出现在覆盖层之外，必须隐藏它的视觉，否则滚动中会同时看到
   * 两个「操作」表头。真实表头仍在无障碍树里（覆盖层 aria-hidden），读屏不受影响。
   */
  const [overflowing, setOverflowing] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const update = () => {
      const overflow = body.scrollWidth - body.clientWidth;
      const atEnd = body.scrollLeft >= overflow - 2;
      setOverflowing(overflow > 4);
      setHintVisible(overflow > 4 && !atEnd);
    };
    update();
    body.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(body);
    return () => {
      body.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [rows.length, visibleColumns.length, loading]);

  const syncHeadScroll = () => {
    const left = bodyRef.current?.scrollLeft ?? 0;
    if (headInnerRef.current) {
      headInnerRef.current.style.transform = left === 0 ? "" : `translateX(${-left}px)`;
    }
  };

  const handleRowKeyDown = (row: T, event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && onRowOpen) {
      event.preventDefault();
      onRowOpen(row);
      return;
    }
    if (event.key === " " && onRowToggle) {
      event.preventDefault();
      onRowToggle(row, modifierState(event));
      return;
    }
    if (event.key === "F10" && event.shiftKey && onRowContextMenu) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      onRowContextMenu(row, { x: rect.left + 24, y: rect.bottom });
    }
  };

  const handleContextMenu = (row: T, event: MouseEvent<HTMLDivElement>) => {
    if (!onRowContextMenu) return;
    event.preventDefault();
    onRowContextMenu(row, { x: event.clientX, y: event.clientY });
  };

  const handleToggleChange = (row: T, event: ChangeEvent<HTMLInputElement>) => {
    // 复选框 change 事件的原生事件是 MouseEvent；这里只取修饰键，避免依赖具体原生类型。
    const native = event.nativeEvent as unknown as {
      shiftKey?: boolean;
      metaKey?: boolean;
      ctrlKey?: boolean;
    };
    onRowToggle?.(row, modifierState(native));
  };

  return (
    <div
      ref={rootRef}
      className={styles.root}
      data-testid={testId}
      data-density={density}
      data-loading={loading ? "1" : undefined}
      data-pinned={pinnedColumn ? "1" : undefined}
      data-overflowing={overflowing ? "1" : undefined}
      role="table"
      aria-label={ariaLabel}
      aria-rowcount={rows.length + 1}
      aria-colcount={columnCount}
      aria-busy={loading || undefined}
      style={
        {
          "--adm-table-min-w": `${minWidth}px`,
          "--adm-table-cols": gridStyle.gridTemplateColumns,
          "--adm-table-pin-w": pinnedWidth,
        } as CSSProperties
      }
    >
      <div className={styles.head} data-testid="admin-table-head" role="rowgroup">
        <div className={styles.headInner} ref={headInnerRef}>
          <div className={styles.grid} role="presentation">
            <div className={`${styles.row} ${styles.rowHead}`} role="row">
              {selectable && (
                <div className={`${styles.cell} ${styles.cellCheck}`} role="columnheader">
                  <label className={`${styles.checkHit} tap-target`}>
                    <input
                      ref={headerCheckRef}
                      type="checkbox"
                      className={styles.check}
                      checked={allSelected}
                      onChange={() => onToggleAll?.()}
                      aria-label="全选已加载行"
                      data-testid="admin-select-all"
                    />
                  </label>
                </div>
              )}
              {visibleColumns.map((column) => {
                const ariaSort = ariaSortOf(column, sort);
                return (
                  <div
                    key={column.id}
                    className={`${styles.cell} ${styles.cellHead}${
                      column.pin === "right" ? ` ${styles.cellPinnedHead}` : ""
                    }${
                      column.align === "right"
                        ? ` ${styles.cellRight}`
                        : column.align === "center"
                          ? ` ${styles.cellCenter}`
                          : ""
                    }${column.className ? ` ${column.className}` : ""}`}
                    role="columnheader"
                    aria-sort={ariaSort}
                    data-col={column.id}
                  >
                    {column.sortable && onSortChange ? (
                      <button
                        type="button"
                        className={`${styles.sort} tap-target`}
                        data-active={sort?.id === column.id ? "1" : undefined}
                        onClick={() => onSortChange(column.id)}
                      >
                        {column.header}
                        <SortGlyph state={ariaSort} />
                      </button>
                    ) : (
                      <span>{column.header}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        {pinnedColumn && (
          // 视觉覆盖层：真实列头仍在表头网格里（读屏唯一来源）；覆盖层只解决
          // 「表头是平移层、无法 sticky」的对齐问题，因此不进入无障碍树。
          <div className={styles.pinnedHead} aria-hidden="true" data-col={pinnedColumn.id}>
            <span>{pinnedColumn.header}</span>
          </div>
        )}
      </div>

      {loading && rows.length === 0 ? (
        <div className={styles.body} role="rowgroup">
          <div className={styles.grid} role="presentation">
            {Array.from({ length: skeletonRows }).map((_, rowIndex) => (
              <div
                className={`${styles.row} ${styles.rowSkeleton}`}
                role="row"
                aria-hidden="true"
                key={`skeleton-${rowIndex}`}
              >
                {Array.from({ length: columnCount }).map((__, cellIndex) => (
                  <div className={styles.cell} role="cell" key={`skeleton-${rowIndex}-${cellIndex}`}>
                    <span className="adm-skeleton adm-skeleton--line" />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className={styles.empty} data-testid="admin-empty">
          {empty ?? (
            <EmptyState
              icon="search"
              title="没有匹配的数据"
              caption="换一个筛选条件，或清除筛选后重试。"
            />
          )}
        </div>
      ) : (
        <div className={styles.body} ref={bodyRef} onScroll={syncHeadScroll} role="rowgroup">
          <div className={styles.grid} role="presentation">
            {rows.map((row) => {
              const key = rowKey(row);
              const selected = selectedIds?.has(key) ?? false;
              const active = activeId === key;
              const label = rowLabel?.(row) ?? key;
              return (
                <div
                  key={key}
                  role="row"
                  aria-selected={selectable ? selected : undefined}
                  aria-current={active ? "true" : undefined}
                  tabIndex={active ? 0 : -1}
                  data-row-id={key}
                  data-selected={selected ? "1" : "0"}
                  data-active={active ? "1" : "0"}
                  data-testid={`${rowTestIdPrefix}-${key}`}
                  className={`${styles.row}${rowClassName ? ` ${rowClassName(row) ?? ""}` : ""}`}
                  onClick={(event) => {
                    // 点击行即把焦点交给行：否则搜索框仍持有焦点，随后的 J/K 会被当作输入而不是行导航。
                    // 只用 preventScroll 聚焦，不改变滚动位置；行自身 tabIndex=-1 即可被脚本聚焦。
                    event.currentTarget.focus({ preventScroll: true });
                    onRowClick?.(row, event);
                  }}
                  onDoubleClick={
                    onRowDoubleClick
                      ? () => onRowDoubleClick(row)
                      : onRowOpen
                        ? () => onRowOpen(row)
                        : undefined
                  }
                  onContextMenu={(event) => handleContextMenu(row, event)}
                  onKeyDown={(event) => handleRowKeyDown(row, event)}
                >
                  {active && (
                    <span className={styles.activeMarker} data-testid="admin-row-active">
                      {key}
                    </span>
                  )}
                  {selectable && (
                    <div
                      className={`${styles.cell} ${styles.cellCheck}`}
                      role="cell"
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                    >
                      <label className={`${styles.checkHit} tap-target`}>
                        <input
                          type="checkbox"
                          className={styles.check}
                          checked={selected}
                          onChange={(event) => handleToggleChange(row, event)}
                          aria-label={`选择 ${label}`}
                          data-testid={`admin-select-${key}`}
                        />
                      </label>
                    </div>
                  )}
                  {visibleColumns.map((column) => (
                    <div
                      key={column.id}
                      role="cell"
                      data-col={column.id}
                      data-title-tone={column.titleTone}
                      className={`${styles.cell}${column.titleTone ? ` ${styles.cellTitle}` : ""}${
                        column.align === "right"
                          ? ` ${styles.cellRight}`
                          : column.align === "center"
                            ? ` ${styles.cellCenter}`
                            : ""
                      }${column.pin === "right" ? ` ${styles.cellPinned}` : ""}${
                        column.className ? ` ${column.className}` : ""
                      }`}
                    >
                      {column.render(row)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {hintVisible && (
        <div className={styles.scrollHint} aria-hidden="true">
          <span>向右滑动查看更多</span>
        </div>
      )}

      {footer && <div className={styles.footer}>{footer}</div>}
    </div>
  );
}

/** 分页信息与游标翻页；游标语义由视图维护。 */
export interface PagerProps {
  /** 筛选后总数（服务端 total）。 */
  total: number;
  /** 当前已加载行数。 */
  loaded: number;
  hasMore: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  prevDisabled?: boolean;
  nextLoading?: boolean;
  /** 行范围起点（从 1 开始）；提供时展示「第 a–b 项」。 */
  rangeStart?: number;
  testId?: string;
}

/** 桌面分页条：只翻游标，不渲染页码（offset 语义与服务端游标不一致）。 */
export function Pager({
  total,
  loaded,
  hasMore,
  onPrev,
  onNext,
  prevDisabled = false,
  nextLoading = false,
  rangeStart,
  testId = "admin-pager",
}: PagerProps) {
  const start = rangeStart ?? (loaded > 0 ? 1 : 0);
  const end = loaded > 0 ? start + loaded - 1 : 0;
  return (
    <div className={styles.pager} data-testid={testId} role="group" aria-label="分页">
      <span className={styles.pagerInfo} data-testid="admin-pager-info" aria-live="polite">
        已加载 <b>{loaded}</b> / 共 <b>{total}</b>
        {loaded > 0 ? ` · 第 ${start}–${end} 项` : ""}
      </span>
      <div className={styles.pagerActions}>
        <Button
          variant="ghost"
          size="sm"
          onClick={onPrev}
          disabled={!onPrev || prevDisabled}
          testId="admin-pager-prev"
        >
          <Icon name="chevronLeft" size={13} strokeWidth={2.1} />
          上一页
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onNext}
          disabled={!hasMore || nextLoading}
          testId="admin-pager-next"
        >
          {nextLoading ? "加载中…" : "下一页"}
          <Icon name="chevronRight" size={13} strokeWidth={2.1} />
        </Button>
      </div>
    </div>
  );
}
