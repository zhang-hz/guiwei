import { useCallback, useMemo, useState } from "react";
import type { Cabinet } from "../../data/model";
import {
  CABINET_DOOR_OPTIONS,
  CABINET_MATERIAL_OPTIONS,
  CABINET_ROW_KINDS,
  CABINET_TEMPLATES,
  addShelfToSection,
  applyCabinetTemplate,
  cabinetCellCount,
  cabinetFromForm,
  createCabinetFormState,
  normalizeSections,
  removeShelfFromSection,
  resizeRowBoundary,
  resizeSectionBoundary,
  structureFromCabinetForm,
  validateCabinetForm,
  type CabinetFormState,
  type CabinetRowConfig,
  type CabinetSectionConfig,
  type CabinetTemplateId,
} from "./model";

/**
 * 柜子定义的唯一状态来源。
 * 手机 NewCabinet 与 PC CabinetEditorDialog 都消费它；
 * 可视化布局编辑器只通过 setSections 回写，结构生成/校验/保存规则集中在这里。
 */
export function useCabinetForm(editing?: Cabinet) {
  const [state, setState] = useState<CabinetFormState>(() => createCabinetFormState(editing));

  const patch = useCallback((next: Partial<CabinetFormState>) => {
    setState((current) => ({ ...current, ...next }));
  }, []);

  const setName = useCallback(
    (name: string) => setState((current) => ({ ...current, name })),
    [],
  );
  const setRoomId = useCallback(
    (roomId: string) => setState((current) => ({ ...current, roomId })),
    [],
  );
  const setWidth = useCallback(
    (width: number) => setState((current) => ({ ...current, width })),
    [],
  );
  const setHeight = useCallback(
    (height: number) => setState((current) => ({ ...current, height })),
    [],
  );
  const setDepth = useCallback(
    (depth: number) => setState((current) => ({ ...current, depth })),
    [],
  );
  const setDoors = useCallback(
    (doors: CabinetFormState["doors"]) => setState((current) => ({ ...current, doors })),
    [],
  );
  const setMaterial = useCallback(
    (material: CabinetFormState["material"]) =>
      setState((current) => ({ ...current, material })),
    [],
  );

  /** 可视化编辑器的唯一写入口；会自动归一化宽度与层高。 */
  const setSections = useCallback(
    (
      value:
        | CabinetSectionConfig[]
        | ((prev: CabinetSectionConfig[]) => CabinetSectionConfig[]),
    ) => {
      setState((current) => ({
        ...current,
        sections: normalizeSections(
          typeof value === "function" ? value(current.sections) : value,
        ),
      }));
    },
    [],
  );

  const updateSection = useCallback(
    (index: number, updater: (section: CabinetSectionConfig) => CabinetSectionConfig) => {
      setSections((current) =>
        current.map((section, sectionIndex) =>
          sectionIndex === index ? updater(section) : section,
        ),
      );
    },
    [setSections],
  );

  const addShelf = useCallback(
    (sectionIndex: number, afterRowIndex: number) => {
      updateSection(sectionIndex, (section) => addShelfToSection(section, afterRowIndex));
    },
    [updateSection],
  );

  const removeShelf = useCallback(
    (sectionIndex: number, rowIndex: number) => {
      updateSection(sectionIndex, (section) => removeShelfFromSection(section, rowIndex));
    },
    [updateSection],
  );

  const resizeRow = useCallback(
    (sectionIndex: number, boundaryIndex: number, delta: number) => {
      updateSection(sectionIndex, (section) =>
        resizeRowBoundary(section, boundaryIndex, delta),
      );
    },
    [updateSection],
  );

  const resizeSection = useCallback(
    (index: number, delta: number) => {
      setSections((current) => resizeSectionBoundary(current, index, delta));
    },
    [setSections],
  );

  const addSection = useCallback(() => {
    setSections((current) => {
      if (current.length >= 6) return current;
      const source = current[current.length - 1];
      return normalizeSections([
        ...current.map((section) => ({
          ...section,
          widthRatio: (section.widthRatio * current.length) / (current.length + 1),
        })),
        {
          id: `sec-${Date.now().toString(36)}-add`,
          widthRatio: 1 / (current.length + 1),
          rows: source.rows.map((row) => ({ ...row })),
        },
      ]);
    });
  }, [setSections]);

  const removeSection = useCallback(
    (index: number) => {
      setSections((current) => {
        if (current.length <= 1) return current;
        return current.filter((_, sectionIndex) => sectionIndex !== index);
      });
    },
    [setSections],
  );

  const setRowKind = useCallback(
    (sectionIndex: number, rowIndex: number, kind: CabinetRowConfig["kind"]) => {
      updateSection(sectionIndex, (section) => ({
        ...section,
        rows: section.rows.map((row, index) =>
          index === rowIndex
            ? { ...row, kind, slots: kind === "shelf" ? Math.max(1, row.slots) : 1 }
            : row,
        ),
      }));
    },
    [updateSection],
  );

  const setRowSlots = useCallback(
    (sectionIndex: number, rowIndex: number, slots: number) => {
      updateSection(sectionIndex, (section) => ({
        ...section,
        rows: section.rows.map((row, index) =>
          index === rowIndex ? { ...row, slots: Math.min(3, Math.max(1, slots)) } : row,
        ),
      }));
    },
    [updateSection],
  );

  const setTemplate = useCallback(
    (templateId: CabinetTemplateId) => {
      setState((current) => applyCabinetTemplate(current, templateId, Boolean(editing)));
    },
    [editing],
  );

  const template = useMemo(
    () =>
      CABINET_TEMPLATES.find((entry) => entry.id === state.templateId) ??
      CABINET_TEMPLATES[0],
    [state.templateId],
  );
  const structure = useMemo(() => structureFromCabinetForm(state), [state]);
  const cellCount = useMemo(
    () => cabinetCellCount(cabinetFromForm(state, editing)),
    [state, editing],
  );
  const errors = useMemo(() => validateCabinetForm(state), [state]);
  const rowCount = useMemo(
    () => state.sections.reduce((sum, section) => sum + section.rows.length, 0),
    [state.sections],
  );

  return {
    state,
    ...state,
    template,
    structure,
    cellCount,
    rowCount,
    errors,
    valid: errors.length === 0,
    patch,
    setName,
    setRoomId,
    setWidth,
    setHeight,
    setDepth,
    setDoors,
    setMaterial,
    setSections,
    updateSection,
    addShelf,
    removeShelf,
    resizeRow,
    resizeSection,
    addSection,
    removeSection,
    setRowKind,
    setRowSlots,
    setTemplate,
    templates: CABINET_TEMPLATES,
    rowKinds: CABINET_ROW_KINDS,
    doorOptions: CABINET_DOOR_OPTIONS,
    materialOptions: CABINET_MATERIAL_OPTIONS,
  };
}
