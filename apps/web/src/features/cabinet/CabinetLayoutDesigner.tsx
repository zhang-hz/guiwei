/**
 * 柜体正视图布局编辑器（手机、平板与 PC 共用）。
 *
 * 职责：按“分区（列）+ 每列独立层板”的结构编辑柜体正视图，拖动分界线改列宽/层高，
 * 预设给出常用排布，可增删分区/层与设置层类型、格位数、每格容量；分区宽/层高既可在
 * 当前选中行以厘米精确输入，也可拖拽隔板调整，两者共用同一比例下限。
 * 尺寸与容量输入均保留本地草稿：合法值时实时提交，失焦/Enter 再收敛，不重写键入中间态。
 *
 * 边界：不做柜体结构归一化与合法性计算（`features/cabinet/model` 与
 * `features/cabinet/layout-sizing` 纯函数）；不直接保存（由页面 mutation 负责）；
 * 不定义柜体整体尺寸，不定义全局样式。
 *
 * 依赖方向：components/surfaces/cabinet 的 CSS Module（视觉）+ features/cabinet/model（数据）
 * + features/cabinet/layout-sizing（尺寸/比例约束）+ features/cabinet/structure-presets
 * （预设、行标签与分区 id）+ 共享 NumberStepper（直接输入字段）+ 共享 ChipButton/Button
 * （工具行预设与分区操作）+ 共享 Stack（工具行自适应换行与语义间距）；不导入页面或数据层。
 *
 * 视觉：全部在 `components/surfaces/cabinet/CabinetLayoutDesigner.module.css`；状态用
 * `aria-pressed`/`data-dragging` 表达；尺寸数字按总量守恒分配，避免逐项四舍五入出现 1 cm
 * 偏差。宽度适配用组件根节点的 `cabinet-designer` 容器查询（不按设备档属性反推宽度）。
 */
import { CABINET_STRUCTURE_LIMITS } from "@guiwei/shared";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { NumberStepper, Stack } from "../../components/layout";
import { Button, ChipButton } from "../../components/ui";
import { parseIntegerDraft, sanitizeIntegerDraft } from "../../components/layout/controls-math";
import { Icon } from "../../lib/icons";
import {
  CABINET_ROW_KINDS,
  addShelfToSection,
  removeShelfFromSection,
  resizeRowBoundary,
  resizeSectionBoundary,
  type CabinetRowConfig,
  type CabinetSectionConfig,
} from "./model";
import {
  CABINET_ROW_MIN_RATIO,
  CABINET_SECTION_MIN_RATIO,
  addSectionToSections,
  allocateIntegerCm,
  canAddSection,
  canAddShelfRow,
  canIncreaseRowSlots,
  integerCmBounds,
  removeSectionFromSections,
  rowHeightBounds,
  sectionWidthBounds,
  setRowHeightCm,
  setSectionWidthCm,
  structureScale,
} from "./layout-sizing";
import {
  STRUCTURE_PRESET_OPTIONS,
  nextSectionId,
  presetSections,
  rowLabel,
  type StructurePreset,
} from "./structure-presets";
import styles from "../../components/surfaces/cabinet/CabinetLayoutDesigner.module.css";

type DragState =
  | { kind: "width"; index: number; startX: number; startY: number }
  | { kind: "height"; section: number; index: number; startX: number; startY: number };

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
  widthCm,
  heightCm,
  variant = "app",
}: {
  sections: CabinetSectionConfig[];
  onChange: (next: CabinetSectionConfig[]) => void;
  /** 柜体物理宽度（cm）；与分区宽度比例互算，用于“分区宽”数值输入。 */
  widthCm: number;
  /** 柜体物理高度（cm）；与层高比例互算，用于“层高”数值输入。 */
  heightCm: number;
  variant?: "app" | "desktop";
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<CabinetSectionConfig[]>([]);
  const sectionsRef = useRef(sections);
  const sizingId = useId();
  const [drag, setDrag] = useState<DragState | null>(null);
  const [selectedSection, setSelectedSection] = useState(0);
  const [selectedRow, setSelectedRow] = useState(0);
  const [preset, setPreset] = useState<StructurePreset>("symmetric");
  /** 本层容量输入的本地草稿；附带分区/行位置，切换选中行时不串值。 */
  const [capacityDraft, setCapacityDraft] = useState<{ key: string; text: string } | null>(
    null,
  );

  useEffect(() => {
    sectionsRef.current = sections;
  }, [sections]);

  const activeSection = Math.min(selectedSection, Math.max(0, sections.length - 1));
  const activeSectionData = sections[activeSection];
  const activeRowIndex = activeSectionData
    ? Math.min(selectedRow, activeSectionData.rows.length - 1)
    : 0;
  const activeRow = activeSectionData?.rows[activeRowIndex];
  const activeRowKey = activeRow ? `${activeSection}:${activeRowIndex}` : null;
  const activeCapacityText =
    activeRow?.capacity === undefined ? "" : String(activeRow.capacity);
  const capacityDraftText = capacityDraft && capacityDraft.key === activeRowKey ? capacityDraft.text : null;
  const widthBounds = integerCmBounds(sectionWidthBounds(sections.length, widthCm));
  const rowBounds = integerCmBounds(
    rowHeightBounds(activeSectionData?.rows.length ?? 1, heightCm),
  );
  // 尺寸字段的整数显示值按总量守恒分配，避免逐项四舍五入产生 1 cm 偏差。
  const sectionWidthsCm = allocateIntegerCm(
    sections.map((section) => section.widthRatio),
    widthCm,
    widthBounds,
  );
  const rowHeightsCm = allocateIntegerCm(
    (activeSectionData?.rows ?? []).map((row) => row.heightRatio),
    heightCm,
    rowBounds,
  );
  const activeSectionWidthCm = sectionWidthsCm[activeSection] ?? widthBounds.min;
  const activeRowHeightCm = rowHeightsCm[activeRowIndex] ?? rowBounds.min;
  const widthHintId = `${sizingId}-section-width-hint`;
  const heightHintId = `${sizingId}-row-height-hint`;
  const kindLabelId = `${sizingId}-kind-label`;
  const slotsLabelId = `${sizingId}-slots-label`;
  const capacityId = `${sizingId}-capacity`;
  const widthHint =
    sections.length <= 1
      ? "固定占满，不可编辑"
      : widthBounds.editable
        ? `范围 ${widthBounds.min}–${widthBounds.max} cm`
        : "当前尺寸下不可调整数范围";
  const rowCount = activeSectionData?.rows.length ?? 1;
  const heightHint =
    rowCount <= 1
      ? "固定占满，不可编辑"
      : rowBounds.editable
        ? `范围 ${rowBounds.min}–${rowBounds.max} cm`
        : "当前高度下不可调整数范围";
  const addSectionAllowed = canAddSection(sections, activeSection);
  const addShelfAllowed = canAddShelfRow(sections, activeSection, activeRowIndex);
  const increaseSlotsAllowed = canIncreaseRowSlots(sections, activeSection, activeRowIndex);
  const scale = structureScale(sections);
  const addSectionTitle = addSectionAllowed
    ? undefined
    : sections.length >= CABINET_STRUCTURE_LIMITS.sections.max
      ? `分区最多 ${CABINET_STRUCTURE_LIMITS.sections.max} 个`
      : "新增分区会超过总层数或总格位上限";
  const addShelfTitle = addShelfAllowed
    ? undefined
    : (activeSectionData?.rows.length ?? 0) >= CABINET_STRUCTURE_LIMITS.rowsPerSection.max
      ? `每分区最多 ${CABINET_STRUCTURE_LIMITS.rowsPerSection.max} 层`
      : scale.rows >= CABINET_STRUCTURE_LIMITS.totalRows
        ? `总层数上限 ${CABINET_STRUCTURE_LIMITS.totalRows} 层`
        : `格位总数上限 ${CABINET_STRUCTURE_LIMITS.totalCells} 个`;
  const slotsPlusTitle = increaseSlotsAllowed
    ? undefined
    : activeRow && activeRow.slots >= CABINET_STRUCTURE_LIMITS.slotsPerRow.max
      ? `每层最多 ${CABINET_STRUCTURE_LIMITS.slotsPerRow.max} 格`
      : `格位总数上限 ${CABINET_STRUCTURE_LIMITS.totalCells} 个`;
  const activeRowDetail = activeRow
    ? activeRow.kind === "shelf"
      ? `层板 · ${activeRow.slots} 格`
      : rowLabel(activeRow)
    : undefined;
  const minSectionRatio = Math.round(CABINET_SECTION_MIN_RATIO * 100);
  const minRowRatio = Math.round(CABINET_ROW_MIN_RATIO * 100);
  const limitHint =
    `下限 分区宽 ≥${minSectionRatio}% / 层高 ≥${minRowRatio}% · 上限 ${CABINET_STRUCTURE_LIMITS.sections.max} 分区` +
    ` / 每区 ${CABINET_STRUCTURE_LIMITS.rowsPerSection.max} 层 / 总 ${CABINET_STRUCTURE_LIMITS.totalRows} 层 / ${CABINET_STRUCTURE_LIMITS.totalCells} 格位`;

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

  const selectSection = (section: number) => {
    setSelectedSection(section);
    setSelectedRow(0);
  };

  const addShelf = () => {
    if (!activeSectionData || !addShelfAllowed) return;
    const section = activeSectionData;
    onChange(
      sections.map((section, index) =>
        index === activeSection ? addShelfToSection(section, activeRowIndex) : section,
      ),
    );
    setSelectedRow((value) => Math.min(value + 1, section.rows.length));
  };

  const removeShelf = () => {
    if (
      !activeSectionData ||
      activeSectionData.rows.length <= CABINET_STRUCTURE_LIMITS.rowsPerSection.min
    ) {
      return;
    }
    onChange(
      sections.map((section, index) =>
        index === activeSection ? removeShelfFromSection(section, activeRowIndex) : section,
      ),
    );
    setSelectedRow((value) => Math.max(0, value - 1));
  };

  const addSection = () => {
    if (!addSectionAllowed) return;
    onChange(addSectionToSections(sections, nextSectionId(), activeSection));
    setSelectedSection(sections.length);
    setSelectedRow(0);
  };

  const removeSection = () => {
    if (sections.length <= CABINET_STRUCTURE_LIMITS.sections.min) return;
    onChange(removeSectionFromSections(sections, activeSection));
    setSelectedSection(Math.max(0, activeSection - 1));
    setSelectedRow(0);
  };

  const applyPreset = (next: StructurePreset) => {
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
                rowIndex === activeRowIndex ? { ...row, ...next } : row,
              ),
            }
          : section,
      ),
    );
  };

  const commitCapacityDraft = () => {
    if (!activeRow) return;
    const key = `${activeSection}:${activeRowIndex}`;
    const text = capacityDraft && capacityDraft.key === key ? capacityDraft.text : null;
    if (text === null) {
      setCapacityDraft(null);
      return;
    }
    const bounds = CABINET_STRUCTURE_LIMITS.rowCapacityPoints;
    if (text.trim() === "") {
      if (activeRow.capacity !== undefined) updateRow({ capacity: undefined });
    } else {
      const parsed = parseIntegerDraft(text);
      if (parsed !== null) {
        const next = Math.min(bounds.max, Math.max(bounds.min, parsed));
        if (next !== activeRow.capacity) updateRow({ capacity: next });
      }
    }
    setCapacityDraft(null);
  };

  const commitSectionWidth = (nextCm: number) => {
    if (!activeSectionData) return;
    onChange(setSectionWidthCm(sections, activeSection, nextCm, widthCm));
  };

  const commitRowHeight = (nextCm: number) => {
    if (!activeSectionData) return;
    onChange(
      sections.map((section, index) =>
        index === activeSection
          ? setRowHeightCm(section, activeRowIndex, nextCm, heightCm)
          : section,
      ),
    );
  };

  return (
    <div className={`cabinet-designer ${styles.root}${variant === "desktop" ? ` ${styles.desktop}` : ""}`}>
      <Stack gap="field">
        <span className={styles.toolbarLabel}>结构视觉编辑</span>
        {/*
         * 标题独占一行，确保预设组与分区操作组在换行后共享同一容器左缘；两组各自用
         * 共享 Stack 换行并排在同一横向 Stack 中，不设自动外边距、断点或固定宽度。
         */}
        <Stack direction="horizontal" gap="field" align="center" wrap>
          <Stack
            direction="horizontal"
            gap="tight"
            align="center"
            wrap
            role="group"
            aria-label="结构预设"
          >
            {STRUCTURE_PRESET_OPTIONS.map(({ value, label }) => (
              <ChipButton
                key={value}
                tone="choice"
                pressed={preset === value}
                testId={`cabinet-preset-${value}`}
                onClick={() => applyPreset(value)}
              >
                {label}
              </ChipButton>
            ))}
          </Stack>
          <Stack direction="horizontal" gap="tight" align="center" wrap>
            <Button
              variant="tint"
              size="sm"
              icon="plus"
              testId="cabinet-add-section"
              onClick={addSection}
              disabled={!addSectionAllowed}
              title={addSectionTitle}
            >
              加分区
            </Button>
            {sections.length > 1 && (
              <Button
                variant="secondary"
                size="sm"
                icon="trash"
                testId="cabinet-remove-section"
                onClick={removeSection}
              >
                删当前分区
              </Button>
            )}
          </Stack>
        </Stack>
      </Stack>

      <div className={styles.columns} role="group" aria-label="分区选择">
        {sections.map((section, index) => (
          <button
            key={section.id}
            type="button"
            className={`${styles.columnTab} tap-target`}
            style={{ flexGrow: section.widthRatio, flexBasis: 1 }}
            data-testid={`cabinet-section-tab-${index}`}
            aria-pressed={activeSection === index}
            onClick={() => selectSection(index)}
          >
            <span className={styles.columnName}>
              <span className={styles.columnNamePrefix}>分区 </span>
              {index + 1}
            </span>
            <span className={styles.columnShare}>
              {(section.widthRatio * 100).toFixed(0)}%
            </span>
          </button>
        ))}
      </div>

      <div className={styles.canvas}>
        <div className={styles.stage}>
          <div className={styles.frameArea} ref={stageRef}>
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
                      <span className={styles.rowLabel}>{rowLabel(row)}</span>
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
                              index === sectionIndex
                                ? resizeRowBoundary(entry, rowIndex, delta)
                                : entry,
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
        </div>
      </div>

      <div className={styles.inspector}>
        <div className={styles.inspectorHead}>
          <div className={styles.selection}>
            <span className={styles.selectionTitle}>
              分区 {activeSection + 1} · 第 {activeRowIndex + 1} 层
            </span>
            {activeRowDetail && (
              <span className={styles.selectionMeta}>{activeRowDetail}</span>
            )}
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={`${styles.action} tap-target`}
              data-testid="cabinet-add-shelf"
              onClick={addShelf}
              disabled={!addShelfAllowed}
              title={addShelfTitle}
            >
              <Icon name="plus" size={13} strokeWidth={2.3} />
              加隔板
            </button>
            <button
              type="button"
              className={`${styles.action} tap-target`}
              data-testid="cabinet-remove-shelf"
              onClick={removeShelf}
              disabled={
                (activeSectionData?.rows.length ?? 0) <=
                CABINET_STRUCTURE_LIMITS.rowsPerSection.min
              }
            >
              <Icon name="minus" size={13} strokeWidth={2.3} />
              删隔板
            </button>
          </div>
        </div>

        <div
          className={styles.fields}
          data-columns={activeRow?.kind === "shelf" ? "3" : "2"}
        >
          <div className={styles.field}>
            <span className={styles.fieldLabel} id={kindLabelId}>
              类型
            </span>
            <div className={styles.kinds} role="group" aria-labelledby={kindLabelId}>
              {CABINET_ROW_KINDS.map((kind) => (
                <button
                  key={kind.value}
                  type="button"
                  className={`${styles.kind} tap-target`}
                  data-testid={`cabinet-kind-${kind.value}`}
                  aria-pressed={activeRow?.kind === kind.value}
                  onClick={() =>
                    updateRow({
                      kind: kind.value,
                      slots:
                        kind.value === "shelf"
                          ? Math.min(
                              CABINET_STRUCTURE_LIMITS.slotsPerRow.max,
                              Math.max(
                                CABINET_STRUCTURE_LIMITS.slotsPerRow.min,
                                activeRow?.slots ?? 2,
                              ),
                            )
                          : CABINET_STRUCTURE_LIMITS.slotsPerRow.min,
                    })
                  }
                >
                  <Icon name={kind.icon} size={13} strokeWidth={2} />
                  {kind.label}
                </button>
              ))}
            </div>
          </div>
          {activeRow?.kind === "shelf" && (
            <div className={styles.field}>
              <span className={styles.fieldLabel} id={slotsLabelId}>
                格位
              </span>
              <div className={styles.slotStepper} role="group" aria-labelledby={slotsLabelId}>
                <button
                  type="button"
                  className="tap-target"
                  aria-label="减少格位"
                  data-testid="cabinet-slots-minus"
                  disabled={
                    !activeRow ||
                    activeRow.slots <= CABINET_STRUCTURE_LIMITS.slotsPerRow.min
                  }
                  onClick={() => {
                    if (
                      !activeRow ||
                      activeRow.slots <= CABINET_STRUCTURE_LIMITS.slotsPerRow.min
                    ) {
                      return;
                    }
                    updateRow({ slots: activeRow.slots - 1 });
                  }}
                >
                  <Icon name="minus" size={12} strokeWidth={2.4} />
                </button>
                <b>{activeRow?.slots ?? 2}</b>
                <button
                  type="button"
                  className="tap-target"
                  aria-label="增加格位"
                  data-testid="cabinet-slots-plus"
                  disabled={!increaseSlotsAllowed}
                  title={slotsPlusTitle}
                  onClick={() => {
                    if (
                      !activeRow ||
                      !increaseSlotsAllowed ||
                      activeRow.slots >= CABINET_STRUCTURE_LIMITS.slotsPerRow.max
                    ) {
                      return;
                    }
                    updateRow({ slots: activeRow.slots + 1 });
                  }}
                >
                  <Icon name="plus" size={12} strokeWidth={2.4} />
                </button>
              </div>
            </div>
          )}
          {activeRow && (
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={capacityId}>
                本层容量
              </label>
              <div className={styles.capacityField} data-testid="cabinet-row-capacity">
                <input
                  id={capacityId}
                  className={styles.capacityInput}
                  type="number"
                  min={CABINET_STRUCTURE_LIMITS.rowCapacityPoints.min}
                  max={CABINET_STRUCTURE_LIMITS.rowCapacityPoints.max}
                  inputMode="numeric"
                  value={capacityDraftText ?? activeCapacityText}
                  placeholder="默认"
                  aria-label="本层每格容量件位"
                  data-testid="cabinet-row-capacity-input"
                  onFocus={() => {
                    if (!activeRowKey) return;
                    setCapacityDraft({ key: activeRowKey, text: activeCapacityText });
                  }}
                  onChange={(event) => {
                    if (!activeRow || !activeRowKey) return;
                    const next = sanitizeIntegerDraft(event.target.value, false);
                    setCapacityDraft({ key: activeRowKey, text: next });
                    const parsed = parseIntegerDraft(next);
                    const bounds = CABINET_STRUCTURE_LIMITS.rowCapacityPoints;
                    if (parsed !== null && parsed >= bounds.min && parsed <= bounds.max) {
                      updateRow({ capacity: parsed });
                    }
                  }}
                  onBlur={commitCapacityDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitCapacityDraft();
                  }}
                />
                {/* 尾部覆盖层不参与输入宽度，数值以整个容量框居中；单位仅展示，重置按钮保持可点。 */}
                <div className={styles.capacityTrailing}>
                  <span className={styles.unit}>件位/格</span>
                  {activeRow.capacity !== undefined && (
                    <button
                      type="button"
                      className="tap-target"
                      aria-label="恢复默认容量"
                      data-testid="cabinet-row-capacity-reset"
                      onClick={() => {
                        setCapacityDraft(null);
                        updateRow({ capacity: undefined });
                      }}
                    >
                      <Icon name="minus" size={12} strokeWidth={2.4} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className={styles.sizing} data-testid="cabinet-sizing">
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <span className={styles.fieldLabel}>分区宽</span>
              <span id={widthHintId} className={styles.fieldMeta}>
                {widthHint}
              </span>
            </div>
            <div className={styles.sizingControl}>
              <NumberStepper
                appearance="field"
                value={activeSectionWidthCm}
                min={widthBounds.min}
                max={widthBounds.max}
                label="分区宽"
                unit="cm"
                describedBy={widthHintId}
                disabled={!widthBounds.editable}
                testId="cabinet-section-width-input"
                onChange={commitSectionWidth}
              />
            </div>
          </div>
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <span className={styles.fieldLabel}>层高</span>
              <span id={heightHintId} className={styles.fieldMeta}>
                {heightHint}
              </span>
            </div>
            <div className={styles.sizingControl}>
              <NumberStepper
                appearance="field"
                value={activeRowHeightCm}
                min={rowBounds.min}
                max={rowBounds.max}
                label="层高"
                unit="cm"
                describedBy={heightHintId}
                disabled={!rowBounds.editable}
                testId="cabinet-row-height-input"
                onChange={commitRowHeight}
              />
            </div>
          </div>
        </div>

        <p className={styles.hint}>
          <span className={styles.hintLine}>
            拖动分隔线或直接输入尺寸 · 其余按比例调整
          </span>
          <span className={styles.hintLine}>{limitHint}</span>
        </p>
      </div>
    </div>
  );
}
