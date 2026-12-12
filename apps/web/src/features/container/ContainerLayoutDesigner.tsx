import { useEffect, useMemo, useRef, useState } from "react";
import type { ContainerCompartmentColumn } from "../../data/model";
import { Icon } from "../../lib/icons";
import {
  addCompartmentColumn,
  addCompartmentRow,
  containerLayoutPreset,
  normalizeContainerColumns,
  removeCompartmentColumn,
  removeCompartmentRow,
  resizeContainerColumnBoundary,
  resizeContainerRowBoundary,
  type ContainerLayoutPreset,
} from "./layout";
import styles from "../../components/surfaces/cabinet/ContainerLayoutDesigner.module.css";

type DragState =
  | { kind: "width"; index: number; startX: number }
  | { kind: "height"; column: number; index: number; startY: number };

/**
 * 收纳盒内部隔板的正视图编辑器。
 * 与柜体布局共享同一套“列 + 每列独立层高”模型与拖拽语义，
 * 但收纳盒有独立的默认布局、预设和尺寸上限。
 */
export function ContainerLayoutDesigner({
  columns,
  onChange,
  variant = "app",
}: {
  columns: ContainerCompartmentColumn[];
  onChange: (next: ContainerCompartmentColumn[]) => void;
  variant?: "app" | "desktop";
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<ContainerCompartmentColumn[]>([]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [selectedColumn, setSelectedColumn] = useState(0);
  const [selectedRow, setSelectedRow] = useState(0);
  const [preset, setPreset] = useState<ContainerLayoutPreset>("single");

  const activeColumnIndex = Math.min(selectedColumn, columns.length - 1);
  const activeColumn = columns[activeColumnIndex];

  const edges = useMemo(() => {
    let cursor = 0;
    return columns.slice(0, -1).map((column, index) => {
      cursor += column.widthRatio;
      return { index, left: cursor };
    });
  }, [columns]);

  const beginWidth = (index: number, event: React.PointerEvent) => {
    event.preventDefault();
    baseRef.current = columns.map((column) => ({
      ...column,
      rows: column.rows.map((row) => ({ ...row })),
    }));
    setDrag({ kind: "width", index, startX: event.clientX });
  };

  const beginHeight = (column: number, index: number, event: React.PointerEvent) => {
    event.preventDefault();
    baseRef.current = columns.map((entry) => ({
      ...entry,
      rows: entry.rows.map((row) => ({ ...row })),
    }));
    setDrag({ kind: "height", column, index, startY: event.clientY });
  };

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const base = baseRef.current;
      if (drag.kind === "width") {
        onChange(
          resizeContainerColumnBoundary(
            base,
            drag.index,
            (event.clientX - drag.startX) / Math.max(1, rect.width),
          ),
        );
      } else {
        onChange(
          base.map((column, index) =>
            index === drag.column
              ? resizeContainerRowBoundary(
                  column,
                  drag.index,
                  (event.clientY - drag.startY) / Math.max(1, rect.height),
                )
              : column,
          ),
        );
      }
    };
    const end = () => setDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [drag, onChange]);

  const updateColumn = (updater: (column: ContainerCompartmentColumn) => ContainerCompartmentColumn) => {
    onChange(
      columns.map((column, index) => (index === activeColumnIndex ? updater(column) : column)),
    );
  };

  const applyPreset = (next: ContainerLayoutPreset) => {
    setPreset(next);
    onChange(containerLayoutPreset(next));
    setSelectedColumn(0);
    setSelectedRow(0);
  };

  return (
    <div className={`container-designer ${styles.root}${variant === "desktop" ? ` ${styles.desktop}` : ""}`}>
      <div className={styles.toolbar}>
        <span className={styles.title}>内部隔板</span>
        <div className={styles.presets}>
          {(
            [
              ["single", "单格"],
              ["two", "两格"],
              ["asymmetric", "不对称"],
              ["grid", "四格"],
            ] as [ContainerLayoutPreset, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={styles.preset}
              aria-pressed={preset === value}
              onClick={() => applyPreset(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={styles.tool}
          onClick={() => onChange(addCompartmentColumn(columns))}
          disabled={columns.length >= 4}
        >
          <Icon name="plus" size={12} strokeWidth={2.2} />
          加一列
        </button>
        {columns.length > 1 && (
          <button
            type="button"
            className={styles.tool}
            onClick={() => {
              onChange(removeCompartmentColumn(columns, activeColumnIndex));
              setSelectedColumn(0);
              setSelectedRow(0);
            }}
          >
            删当前列
          </button>
        )}
      </div>

      <div className={styles.stage} ref={stageRef}>
        <div className={styles.box}>
          {columns.map((column, columnIndex) => (
            <div
              key={column.id}
              className={styles.column}
              data-active={activeColumnIndex === columnIndex ? "1" : undefined}
              style={{ flexGrow: column.widthRatio, flexBasis: 1 }}
              onClick={() => {
                setSelectedColumn(columnIndex);
                setSelectedRow(0);
              }}
            >
              {column.rows.map((row, rowIndex) => (
                <button
                  type="button"
                  key={row.id}
                  className={styles.cell}
                  aria-pressed={
                    activeColumnIndex === columnIndex && selectedRow === rowIndex
                  }
                  style={{ flexGrow: row.heightRatio, flexBasis: 1 }}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelectedColumn(columnIndex);
                    setSelectedRow(rowIndex);
                  }}
                  aria-label={`第 ${columnIndex + 1} 列第 ${rowIndex + 1} 格`}
                >
                  {(row.heightRatio * 100).toFixed(0)}%
                </button>
              ))}
              {column.rows.slice(0, -1).map((_, rowIndex) => {
                const top = column.rows
                  .slice(0, rowIndex + 1)
                  .reduce((sum, row) => sum + row.heightRatio, 0);
                return (
                  <div
                    key={`h-${rowIndex}`}
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="水平隔板"
                    tabIndex={0}
                    className={styles.hhandle}
                    data-dragging={
                      drag?.kind === "height" &&
                      drag.column === columnIndex &&
                      drag.index === rowIndex
                        ? "1"
                        : undefined
                    }
                    style={{ top: `${top * 100}%` }}
                    onPointerDown={(event) => beginHeight(columnIndex, rowIndex, event)}
                  />
                );
              })}
            </div>
          ))}
        </div>
        {edges.map((edge) => (
          <div
            key={`v-${edge.index}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="竖直隔板"
            tabIndex={0}
            className={styles.vhandle}
            data-dragging={drag?.kind === "width" && drag.index === edge.index ? "1" : undefined}
            style={{ left: `${edge.left * 100}%` }}
            onPointerDown={(event) => beginWidth(edge.index, event)}
          />
        ))}
      </div>

      <div className={styles.editbar}>
        <span>
          第 {activeColumnIndex + 1} 列 · 第 {selectedRow + 1} 格
        </span>
        <button
          type="button"
          className={styles.action}
          onClick={() => updateColumn((column) => addCompartmentRow(column))}
        >
          <Icon name="plus" size={11} strokeWidth={2.2} />
          加隔板
        </button>
        <button
          type="button"
          className={styles.action}
          onClick={() => updateColumn((column) => removeCompartmentRow(column, selectedRow))}
          disabled={activeColumn?.rows.length <= 1}
        >
          <Icon name="minus" size={11} strokeWidth={2.2} />
          删隔板
        </button>
      </div>
      <p className={styles.hint}>
        拖动竖线调整列宽，拖动横线调整每格高度；每列隔板独立，可做不对称收纳。盒内隔板只影响视觉分区，容量仍按件位计算。
      </p>
    </div>
  );
}

export function normalizeColumnsForSave(
  columns: ContainerCompartmentColumn[],
): ContainerCompartmentColumn[] {
  return normalizeContainerColumns(columns);
}
