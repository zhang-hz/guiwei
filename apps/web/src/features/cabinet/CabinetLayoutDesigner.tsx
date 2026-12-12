/**
 * 柜体正视图布局编辑器（手机、平板与 PC 共用）。
 *
 * 职责：按“分区（列）+ 每列独立层板”的结构编辑柜体正视图，拖动分界线改列宽/层高，
 * 预设给出常用排布，可增删分区/层与设置层类型、格位数、每格容量。
 *
 * 边界：不做柜体结构归一化与合法性计算（`features/cabinet/model` 纯函数）；
 * 不直接保存（由页面 mutation 负责）；不定义全局样式。
 *
 * 依赖方向：components/surfaces/cabinet 的 CSS Module（视觉）+ features/cabinet/model（数据）；
 * 不导入页面或数据层。
 *
 * 视觉：全部在 `components/surfaces/cabinet/CabinetLayoutDesigner.module.css`；状态用
 * `aria-pressed`/`data-dragging` 表达，宽度适配用 `@container app`（不按设备档属性反推宽度）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../lib/icons";
import {
  CABINET_ROW_KINDS,
  addShelfToSection,
  normalizeRows,
  normalizeSections,
  removeShelfFromSection,
  resizeRowBoundary,
  resizeSectionBoundary,
  type CabinetRowConfig,
  type CabinetSectionConfig,
} from "./model";
import styles from "../../components/surfaces/cabinet/CabinetLayoutDesigner.module.css";

type DragState =
  | { kind: "width"; index: number; startX: number; startY: number }
  | { kind: "height"; section: number; index: number; startX: number; startY: number };

type Preset = "symmetric" | "left-wide" | "left-dense" | "mixed";

function makeRows(kinds: CabinetRowConfig["kind"][]): CabinetRowConfig[] {
  return normalizeRows(
    kinds.map((kind) => ({ kind, slots: kind === "shelf" ? 2 : 1, heightRatio: 1 })),
  );
}

function presetSections(preset: Preset): CabinetSectionConfig[] {
  const stamp = Date.now().toString(36);
  if (preset === "symmetric") {
    return normalizeSections([
      { id: `sym-a-${stamp}`, widthRatio: 0.5, rows: makeRows(["shelf", "shelf", "hanging"]) },
      { id: `sym-b-${stamp}`, widthRatio: 0.5, rows: makeRows(["shelf", "shelf", "hanging"]) },
    ]);
  }
  if (preset === "left-wide") {
    return normalizeSections([
      { id: `lw-a-${stamp}`, widthRatio: 0.68, rows: makeRows(["shelf", "shelf", "drawer"]) },
      { id: `lw-b-${stamp}`, widthRatio: 0.32, rows: makeRows(["shelf", "hanging"]) },
    ]);
  }
  if (preset === "left-dense") {
    return normalizeSections([
      { id: `ld-a-${stamp}`, widthRatio: 0.5, rows: makeRows(["shelf", "shelf", "shelf", "drawer"]) },
      { id: `ld-b-${stamp}`, widthRatio: 0.5, rows: makeRows(["hanging", "shelf"]) },
    ]);
  }
  return normalizeSections([
    { id: `mx-a-${stamp}`, widthRatio: 0.22, rows: makeRows(["shelf", "shelf"]) },
    { id: `mx-b-${stamp}`, widthRatio: 0.46, rows: makeRows(["hanging", "shelf", "drawer", "shelf"]) },
    { id: `mx-c-${stamp}`, widthRatio: 0.32, rows: makeRows(["shelf", "shelf", "drawer"]) },
  ]);
}

function rowLabel(row: CabinetRowConfig): string {
  if (row.kind === "drawer") return "抽屉";
  if (row.kind === "hanging") return "挂衣";
  return `${row.slots} 格`;
}

/**
 * 柜体正视图布局编辑器。
 *
 * - 每列（分区）有独立的层板，所以可以左右不对称；
 * - 拖动列间竖线改变分区宽度；
 * - 拖动层间横线改变层高；
 * - 选中一层后可改类型、格位数、加/删层；
 * - 手机与 PC 共用同一份 sections 数据与操作，平台只影响尺寸和控件密度。
 */
export function CabinetLayoutDesigner({
  sections,
  onChange,
  variant = "app",
}: {
  sections: CabinetSectionConfig[];
  onChange: (next: CabinetSectionConfig[]) => void;
  variant?: "app" | "desktop";
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<CabinetSectionConfig[]>([]);
  const sectionsRef = useRef(sections);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [selectedSection, setSelectedSection] = useState(0);
  const [selectedRow, setSelectedRow] = useState(0);
  const [preset, setPreset] = useState<Preset>("symmetric");

  useEffect(() => {
    sectionsRef.current = sections;
  }, [sections]);

  const activeSection = Math.min(selectedSection, sections.length - 1);
  const activeRow = sections[activeSection]?.rows[Math.min(selectedRow, sections[activeSection].rows.length - 1)];

  const columnEdges = useMemo(() => {
    let cursor = 0;
    return sections.slice(0, -1).map((section, index) => {
      cursor += section.widthRatio;
      return { index, left: cursor };
    });
  }, [sections]);

  const beginWidthDrag = (index: number, event: React.PointerEvent) => {
    event.preventDefault();
    baseRef.current = sections.map((section) => ({
      ...section,
      rows: section.rows.map((row) => ({ ...row })),
    }));
    setDrag({ kind: "width", index, startX: event.clientX, startY: event.clientY });
  };

  const beginHeightDrag = (section: number, index: number, event: React.PointerEvent) => {
    event.preventDefault();
    baseRef.current = sections.map((entry) => ({
      ...entry,
      rows: entry.rows.map((row) => ({ ...row })),
    }));
    setDrag({ kind: "height", section, index, startX: event.clientX, startY: event.clientY });
  };

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const base = baseRef.current;
      if (drag.kind === "width") {
        const delta = (event.clientX - drag.startX) / Math.max(1, rect.width);
        onChange(resizeSectionBoundary(base, drag.index, delta));
      } else {
        const delta = (event.clientY - drag.startY) / Math.max(1, rect.height);
        onChange(
          base.map((section, index) =>
            index === drag.section ? resizeRowBoundary(section, drag.index, delta) : section,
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

  const selectRow = (section: number, row: number) => {
    setSelectedSection(section);
    setSelectedRow(row);
  };

  const addShelf = () => {
    onChange(
      sections.map((section, index) =>
        index === activeSection ? addShelfToSection(section, selectedRow) : section,
      ),
    );
    setSelectedRow((value) => Math.min(value + 1, sections[activeSection].rows.length));
  };

  const removeShelf = () => {
    if (!sections[activeSection] || sections[activeSection].rows.length <= 1) return;
    onChange(
      sections.map((section, index) =>
        index === activeSection ? removeShelfFromSection(section, selectedRow) : section,
      ),
    );
    setSelectedRow((value) => Math.max(0, value - 1));
  };

  const addSection = () => {
    if (sections.length >= 6) return;
    const stamp = Date.now().toString(36);
    const source = sections[activeSection] ?? sections[sections.length - 1];
    onChange(
      normalizeSections([
        ...sections.map((entry) => ({
          ...entry,
          widthRatio: (entry.widthRatio * sections.length) / (sections.length + 1),
        })),
        {
          id: `sec-${stamp}-${sections.length}`,
          widthRatio: 1 / (sections.length + 1),
          rows: source.rows.map((row) => ({ ...row })),
        },
      ]),
    );
    setSelectedSection(sections.length);
    setSelectedRow(0);
  };

  const removeSection = () => {
    if (sections.length <= 1) return;
    const next = sections.filter((_, index) => index !== activeSection);
    onChange(normalizeSections(next));
    setSelectedSection(Math.max(0, activeSection - 1));
    setSelectedRow(0);
  };

  const applyPreset = (next: Preset) => {
    setPreset(next);
    onChange(presetSections(next));
    setSelectedSection(0);
    setSelectedRow(0);
  };

  const updateRow = (next: Partial<CabinetRowConfig>) => {
    onChange(
      sections.map((section, index) =>
        index === activeSection
          ? {
              ...section,
              rows: section.rows.map((row, rowIndex) =>
                rowIndex === selectedRow ? { ...row, ...next } : row,
              ),
            }
          : section,
      ),
    );
  };

  return (
    <div className={`cabinet-designer ${styles.root}${variant === "desktop" ? ` ${styles.desktop}` : ""}`}>
      <div className={styles.toolbar}>
        <span className={styles.toolbarLabel}>结构视觉编辑</span>
        <div className={styles.presets}>
          {(
            [
              ["symmetric", "对称"],
              ["left-wide", "左宽右窄"],
              ["left-dense", "左密右疏"],
              ["mixed", "混合"],
            ] as [Preset, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`${styles.preset} tap-target`}
              data-testid={`cabinet-preset-${value}`}
              aria-pressed={preset === value}
              onClick={() => applyPreset(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`${styles.tool} tap-target`}
          data-testid="cabinet-add-section"
          onClick={addSection}
          disabled={sections.length >= 6}
        >
          <Icon name="plus" size={13} strokeWidth={2.2} />
          加分区
        </button>
        {sections.length > 1 && (
          <button
            type="button"
            className={`${styles.tool} tap-target`}
            data-testid="cabinet-remove-section"
            onClick={removeSection}
          >
            <Icon name="trash" size={13} strokeWidth={1.9} />
            删当前分区
          </button>
        )}
      </div>

      <div className={styles.columns}>
        {sections.map((section, index) => (
          <button
            key={section.id}
            type="button"
            className={`${styles.columnTab} tap-target`}
            style={{ flexGrow: section.widthRatio }}
            data-testid={`cabinet-section-tab-${index}`}
            aria-pressed={activeSection === index}
            onClick={() => {
              setSelectedSection(index);
              setSelectedRow(0);
            }}
          >
            分区 {index + 1} · {(section.widthRatio * 100).toFixed(0)}%
          </button>
        ))}
      </div>

      <div className={styles.stage} ref={stageRef}>
        <div className={styles.frame}>
          {sections.map((section, sectionIndex) => (
            <div
              key={section.id}
              className={styles.section}
              style={{ flexGrow: section.widthRatio, flexBasis: 1 }}
            >
              {section.rows.map((row, rowIndex) => (
                <button
                  key={`${section.id}-r${rowIndex}`}
                  type="button"
                  className={styles.row}
                  data-kind={row.kind}
                  style={{ flexGrow: row.heightRatio, flexBasis: 1 }}
                  data-testid={`cabinet-row-${sectionIndex}-${rowIndex}`}
                  onClick={() => selectRow(sectionIndex, rowIndex)}
                  aria-label={`分区 ${sectionIndex + 1} 第 ${rowIndex + 1} 层`}
                  aria-pressed={activeSection === sectionIndex && selectedRow === rowIndex}
                >
                  {row.kind === "drawer" && <span className={styles.drawer} />}
                  {row.kind === "hanging" && <span className={styles.rod} />}
                  {row.kind === "shelf" &&
                    Array.from({ length: row.slots - 1 }).map((_, slot) => (
                      <span
                        key={slot}
                        className={styles.slot}
                        style={{ left: `${((slot + 1) / row.slots) * 100}%` }}
                      />
                    ))}
                  <span className={styles.rowLabel}>
                    {rowLabel(row)}
                  </span>
                </button>
              ))}
              {section.rows.slice(0, -1).map((_, rowIndex) => {
                const top = section.rows
                  .slice(0, rowIndex + 1)
                  .reduce((sum, entry) => sum + entry.heightRatio, 0);
                return (
                  <div
                    key={`h-${section.id}-${rowIndex}`}
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label={`分区 ${sectionIndex + 1} 第 ${rowIndex + 1} 层隔板`}
                    tabIndex={0}
                    className={styles.shelfHandle}
                    data-dragging={
                      drag?.kind === "height" &&
                      drag.section === sectionIndex &&
                      drag.index === rowIndex
                        ? "1"
                        : undefined
                    }
                    style={{ top: `${top * 100}%` }}
                    onPointerDown={(event) => beginHeightDrag(sectionIndex, rowIndex, event)}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                      event.preventDefault();
                      const delta = event.key === "ArrowUp" ? -0.035 : 0.035;
                      onChange(
                        sections.map((entry, index) =>
                          index === sectionIndex ? resizeRowBoundary(entry, rowIndex, delta) : entry,
                        ),
                      );
                    }}
                  />
                );
              })}
            </div>
          ))}
        </div>
        {columnEdges.map((edge) => (
          <div
            key={`v-${edge.index}`}
            role="separator"
            aria-orientation="vertical"
            aria-label={`分区 ${edge.index + 1} 与 ${edge.index + 2} 之间的竖隔板`}
            tabIndex={0}
            className={styles.columnHandle}
            data-dragging={drag?.kind === "width" && drag.index === edge.index ? "1" : undefined}
            style={{ left: `${edge.left * 100}%` }}
            onPointerDown={(event) => beginWidthDrag(edge.index, event)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const delta = event.key === "ArrowLeft" ? -0.025 : 0.025;
              onChange(resizeSectionBoundary(sections, edge.index, delta));
            }}
          />
        ))}
      </div>

      <div className={styles.editbar}>
        <div className={styles.selection}>
          <b>
            分区 {activeSection + 1} · 第 {selectedRow + 1} 层
          </b>
          {activeRow && <span>{rowLabel(activeRow)}</span>}
        </div>
        <div className={styles.kinds}>
          {CABINET_ROW_KINDS.map((kind) => (
            <button
              key={kind.value}
              type="button"
              className={`${styles.kind} tap-target`}
              data-testid={`cabinet-kind-${kind.value}`}
              aria-pressed={activeRow?.kind === kind.value}
              onClick={() => updateRow({ kind: kind.value, slots: kind.value === "shelf" ? activeRow?.slots ?? 2 : 1 })}
            >
              <Icon name={kind.icon} size={12} strokeWidth={2} />
              {kind.label}
            </button>
          ))}
        </div>
        {activeRow?.kind === "shelf" && (
          <div className={styles.stepper}>
            <span>格位</span>
            <button
              type="button"
              className="tap-target"
              aria-label="减少格位"
              data-testid="cabinet-slots-minus"
              onClick={() => updateRow({ slots: Math.max(1, (activeRow?.slots ?? 2) - 1) })}
            >
              <Icon name="minus" size={11} strokeWidth={2.4} />
            </button>
            <b>{activeRow?.slots ?? 2}</b>
            <button
              type="button"
              className="tap-target"
              aria-label="增加格位"
              data-testid="cabinet-slots-plus"
              onClick={() => updateRow({ slots: Math.min(4, (activeRow?.slots ?? 2) + 1) })}
            >
              <Icon name="plus" size={11} strokeWidth={2.4} />
            </button>
          </div>
        )}
        {activeRow && (
          <label className={`${styles.stepper} tap-target`} data-testid="cabinet-row-capacity">
            <span>本层容量</span>
            <input
              className={styles.capacityInput}
              type="number"
              min={1}
              max={20}
              inputMode="numeric"
              value={activeRow.capacity ?? ""}
              placeholder="默认"
              aria-label="本层每格容量件位"
              data-testid="cabinet-row-capacity-input"
              onChange={(event) => {
                const raw = event.target.value;
                if (raw.trim() === "") {
                  updateRow({ capacity: undefined });
                  return;
                }
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) return;
                updateRow({ capacity: Math.min(20, Math.max(1, Math.round(parsed))) });
              }}
            />
            <span>件位/格</span>
            {activeRow.capacity !== undefined && (
              <button
                type="button"
                className="tap-target"
                aria-label="恢复默认容量"
                data-testid="cabinet-row-capacity-reset"
                onClick={() => updateRow({ capacity: undefined })}
              >
                <Icon name="minus" size={11} strokeWidth={2.4} />
              </button>
            )}
          </label>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.action} tap-target`}
            data-testid="cabinet-add-shelf"
            onClick={addShelf}
          >
            <Icon name="plus" size={12} strokeWidth={2.3} />
            加隔板
          </button>
          <button
            type="button"
            className={`${styles.action} tap-target`}
            data-testid="cabinet-remove-shelf"
            onClick={removeShelf}
            disabled={sections[activeSection]?.rows.length <= 1}
          >
            <Icon name="minus" size={12} strokeWidth={2.3} />
            删隔板
          </button>
        </div>
      </div>
      <p className={styles.hint}>
        拖动竖线调整分区宽度，拖动横线调整层高；点选某层后可改类型、格位数或增删隔板。
      </p>
    </div>
  );
}
