/**
 * 柜体结构编辑器的纯数据模型（分区/层配置、比例归一化、模板默认值与旧表单模型）。
 *
 * 职责：定义 `CabinetSectionConfig`/`CabinetRowConfig` 与模板默认值，归一化分区宽度和层高，
 * 支持增删分区/层与拖拽边界调整；比例算法与最小比例常量来自同目录的 `layout-sizing`。
 *
 * 边界：不依赖 React、设备或网络；不读写服务端，不执行保存。`definition.ts` 负责当前
 * `/new-cabinet` 的请求与共享契约校验，本文件的旧表单模型仅为兼容保留既有导出。
 *
 * 依赖方向：数据层模型类型（`data/model`）与 `layout-sizing` 纯函数；禁止被 `layout-sizing`
 * 反向做运行时导入（`layout-sizing` 只可类型引用本文件）。
 *
 * 关键不变量：`normalizeRows` 后同一分区的 `heightRatio` 之和为 1，`normalizeSections` 后
 * `widthRatio` 之和为 1；拖拽、键盘微调与数值输入共用 `CABINET_SECTION_MIN_RATIO` /
 * `CABINET_ROW_MIN_RATIO` 下限，既有分区/层 id 在调整与增删中保持不变；新增层由
 * `nextRowId` 分配不与既有行冲突的稳定 id。
 */
import { CABINET_STRUCTURE_ID_PATTERN, CABINET_STRUCTURE_LIMITS } from "@guiwei/shared";

import type {
  Cabinet,
  CabinetStructure,
  StructureRow,
  StructureSection,
} from "../../data/model";
import { generateCells } from "../../data/model";
import type { IconName } from "../../lib/icons";

import {
  CABINET_ROW_MIN_RATIO,
  CABINET_SECTION_MIN_RATIO,
  normalizeRatios,
  slotsForNewShelfRow,
} from "./layout-sizing";

export type CabinetTemplateId = "wardrobe" | "drawer" | "cabinet" | "shelf" | "shoe";

export interface CabinetTemplate {
  id: CabinetTemplateId;
  name: string;
  caption: string;
  glyph: "wardrobe" | "drawer" | "kitchen" | "bookshelf" | "shoe";
  rows: number;
  cols: number;
  doors: CabinetStructure["doors"];
  material: CabinetStructure["material"];
  width: number;
  height: number;
  depth: number;
}

export const CABINET_TEMPLATES: CabinetTemplate[] = [
  { id: "wardrobe", name: "衣柜", caption: "挂衣 + 层板 + 抽屉", glyph: "wardrobe", rows: 3, cols: 2, doors: "hinged", material: "cream", width: 180, height: 220, depth: 60 },
  { id: "drawer", name: "抽屉柜", caption: "多抽屉，证件数码", glyph: "drawer", rows: 4, cols: 2, doors: "none", material: "oak", width: 110, height: 120, depth: 50 },
  { id: "cabinet", name: "吊柜", caption: "厨房与囤货", glyph: "kitchen", rows: 3, cols: 2, doors: "hinged", material: "ash", width: 120, height: 90, depth: 35 },
  { id: "shelf", name: "书架", caption: "开放层板", glyph: "bookshelf", rows: 5, cols: 3, doors: "none", material: "walnut", width: 90, height: 180, depth: 30 },
  { id: "shoe", name: "鞋柜", caption: "玄关鞋与随身物", glyph: "shoe", rows: 3, cols: 2, doors: "sliding", material: "cream", width: 120, height: 100, depth: 35 },
];

export const CABINET_ROW_KINDS: { value: StructureRow["kind"]; label: string; icon: IconName }[] = [
  { value: "shelf", label: "层板", icon: "layers" },
  { value: "drawer", label: "抽屉", icon: "drawer" },
  { value: "hanging", label: "挂衣", icon: "door" },
];

export const CABINET_DOOR_OPTIONS: { value: CabinetStructure["doors"]; label: string }[] = [
  { value: "none", label: "无门" },
  { value: "hinged", label: "对开门" },
  { value: "sliding", label: "移门" },
];

export const CABINET_MATERIAL_OPTIONS: {
  value: CabinetStructure["material"];
  label: string;
  color: string;
}[] = [
  { value: "cream", label: "奶白", color: "#EFE6D5" },
  { value: "oak", label: "橡木", color: "#C9A97C" },
  { value: "walnut", label: "胡桃", color: "#8B6544" },
  { value: "ash", label: "白蜡", color: "#D8D2C6" },
];

export interface CabinetRowConfig {
  /**
   * 既有行 id（编辑时保留，保证结构 apply 前后 cellKey 不漂移）。
   *
   * 新增层由 `addShelfToSection` 生成唯一 id；只有外部状态带入的历史缺失行，才由
   * `definition.ts` 的结构规整按未占用候选补齐。可视化编辑器通过 `{...row}` 透传该字段，
   * 因此拖拽调整不会把既有行 id 丢掉。
   */
  id?: string;
  kind: StructureRow["kind"];
  slots: number;
  /** 该层在此分区内的相对高度，分区内所有层之和为 1 */
  heightRatio: number;
  /** 该层格位的容量覆盖（件位）；缺省按格位类型默认值。 */
  capacity?: number;
}

export interface CabinetSectionConfig {
  id: string;
  /** 该分区在柜体宽度中的相对宽度，所有分区之和为 1 */
  widthRatio: number;
  /** 每个分区有独立层板，因此可以左右不对称 */
  rows: CabinetRowConfig[];
}

export interface CabinetFormState {
  templateId: CabinetTemplateId;
  name: string;
  roomId: string;
  width: number;
  height: number;
  depth: number;
  sections: CabinetSectionConfig[];
  doors: CabinetStructure["doors"];
  material: CabinetStructure["material"];
}

let sectionSeed = 0;

function sectionId(): string {
  sectionSeed += 1;
  return `sec-${Date.now().toString(36)}-${sectionSeed}`;
}

let rowSequence = 0;

/**
 * 生成新增层使用的行 id。
 *
 * 采用「`r-` 前缀 + 时间戳后缀 + 进程内递增序列」，与分区 id 生成器保持同一风格；组合长度
 * 不超过共享契约的 16 字符上限，且不复用行索引，因此不会与 `r0`/`r1` 等既有 id 相撞。
 * 生成结果一旦写入即保持稳定，后续插入/排序不会重新编号。
 *
 * @param usedIds 当前分区已占用的行 id；只读，不修改传入集合。候选冲突时继续递增序列。
 * @returns 符合 `CABINET_STRUCTURE_ID_PATTERN` 且不在 `usedIds` 中的行 id。
 */
export function nextRowId(usedIds: Iterable<string> = []): string {
  const used = new Set(usedIds);
  let id: string;
  do {
    rowSequence += 1;
    const stamp = Date.now().toString(36).slice(-6);
    const sequence = rowSequence.toString(36).slice(-7);
    id = `r-${stamp}-${sequence}`;
  } while (used.has(id) || !CABINET_STRUCTURE_ID_PATTERN.test(id));
  return id;
}

export function rowsForTemplate(template: CabinetTemplate): CabinetRowConfig[] {
  const heightRatio = 1 / template.rows;
  return Array.from({ length: template.rows }, (_, index) => ({
    kind:
      template.id === "wardrobe" && index === template.rows - 1
        ? "hanging"
        : template.id === "drawer" && index > 0
          ? "drawer"
          : "shelf",
    slots: template.id === "drawer" ? 1 : 2,
    heightRatio,
  }));
}

export function normalizeRows(rows: CabinetRowConfig[]): CabinetRowConfig[] {
  const safe = rows.length > 0 ? rows : [{ kind: "shelf" as const, slots: 2, heightRatio: 1 }];
  const ratios = normalizeRatios(
    safe.map((row) => row.heightRatio),
    CABINET_ROW_MIN_RATIO,
  );
  return safe.map((row, index) => ({
    ...row,
    heightRatio: ratios[index] ?? row.heightRatio,
  }));
}

export function normalizeSections(sections: CabinetSectionConfig[]): CabinetSectionConfig[] {
  const safe = sections.length > 0 ? sections : [{ id: sectionId(), widthRatio: 1, rows: rowsForTemplate(CABINET_TEMPLATES[0]) }];
  const ratios = normalizeRatios(
    safe.map((section) => section.widthRatio),
    CABINET_SECTION_MIN_RATIO,
  );
  return safe.map((section, index) => ({
    ...section,
    widthRatio: ratios[index] ?? section.widthRatio,
    rows: normalizeRows(section.rows),
  }));
}

function templateSections(template: CabinetTemplate): CabinetSectionConfig[] {
  return normalizeSections(
    Array.from({ length: template.cols }, () => ({
      id: sectionId(),
      widthRatio: 1 / template.cols,
      rows: rowsForTemplate(template),
    })),
  );
}

export function createCabinetFormState(editing?: Cabinet): CabinetFormState {
  const fallback = CABINET_TEMPLATES[0];
  if (!editing) {
    return {
      templateId: fallback.id,
      name: "新衣柜",
      roomId: "room-bedroom",
      width: fallback.width,
      height: fallback.height,
      depth: fallback.depth,
      sections: templateSections(fallback),
      doors: fallback.doors,
      material: fallback.material,
    };
  }
  const template = CABINET_TEMPLATES.find((entry) => entry.name === editing.template) ?? fallback;
  const sections = editing.structure.sections.map((section) => ({
    id: section.id || sectionId(),
    widthRatio: section.widthRatio,
    rows: section.rows.map((row) => ({
      kind: row.kind,
      slots: row.slots,
      heightRatio: row.heightRatio,
    })),
  }));
  return {
    templateId: template.id,
    name: editing.name,
    roomId: editing.roomId,
    width: editing.dimsCm[0],
    height: editing.dimsCm[1],
    depth: editing.dimsCm[2],
    sections: normalizeSections(
      sections.length > 0
        ? sections
        : [{ id: sectionId(), widthRatio: 1, rows: rowsForTemplate(template) }],
    ),
    doors: editing.structure.doors,
    material: editing.structure.material,
  };
}

export function applyCabinetTemplate(
  state: CabinetFormState,
  templateId: CabinetTemplateId,
  isEditing: boolean,
): CabinetFormState {
  const template = CABINET_TEMPLATES.find((entry) => entry.id === templateId) ?? CABINET_TEMPLATES[0];
  return {
    ...state,
    templateId: template.id,
    name: isEditing ? state.name : `新${template.name}`,
    width: template.width,
    height: template.height,
    depth: template.depth,
    sections: templateSections(template),
    doors: template.doors,
    material: template.material,
  };
}

export function structureFromCabinetForm(
  state: CabinetFormState,
  version = 1,
): CabinetStructure {
  const normalized = normalizeSections(state.sections);
  const sectionList: StructureSection[] = normalized.map((section, sectionIndex) => ({
    id: section.id || `s${sectionIndex}`,
    widthRatio: section.widthRatio,
    rows: normalizeRows(section.rows).map((row, rowIndex) => ({
      id: `r${rowIndex}`,
      heightRatio: row.heightRatio,
      kind: row.kind,
      slots: row.kind === "shelf" ? Math.max(1, row.slots) : 1,
    })),
  }));
  return {
    version,
    sections: sectionList,
    doors: state.doors,
    doorCount: state.doors === "none" ? 0 : 2,
    material: state.material,
  };
}

export function cabinetFromForm(state: CabinetFormState, editing?: Cabinet): Cabinet {
  const structure = structureFromCabinetForm(
    state,
    (editing?.structure.version ?? 0) + 1,
  );
  return {
    id: editing?.id ?? `cab-new-${Date.now()}`,
    roomId: state.roomId,
    name: state.name.trim() || `新${CABINET_TEMPLATES.find((entry) => entry.id === state.templateId)?.name ?? "柜子"}`,
    template: CABINET_TEMPLATES.find((entry) => entry.id === state.templateId)?.name ?? "衣柜",
    dimsCm: [state.width, state.height, state.depth],
    structure,
  };
}

export function validateCabinetForm(state: CabinetFormState): string[] {
  const errors: string[] = [];
  if (!state.name.trim()) errors.push("请填写柜子名称");
  if (state.width < 40 || state.width > 260) errors.push("宽度需在 40–260 cm 之间");
  if (state.height < 40 || state.height > 260) errors.push("高度需在 40–260 cm 之间");
  if (state.depth < 20 || state.depth > 90) errors.push("深度需在 20–90 cm 之间");
  if (state.sections.length < 1 || state.sections.length > 6) errors.push("分区需在 1–6 列之间");
  if (state.sections.some((section) => section.rows.length < 1)) errors.push("每个分区至少需要一层");
  if (
    state.sections.some((section) =>
      section.rows.some((row) => row.slots < 1 || row.slots > 3),
    )
  ) {
    errors.push("每层格位需在 1–3 之间");
  }
  return errors;
}

export function cabinetCellCount(cabinet: Cabinet): number {
  return generateCells(cabinet.id, cabinet.structure).length;
}

/** 在指定分区某层之后加一块隔板；沿用该层类型与格位。 */
export function addShelfToSection(
  section: CabinetSectionConfig,
  afterIndex: number,
): CabinetSectionConfig {
  if (section.rows.length >= CABINET_STRUCTURE_LIMITS.rowsPerSection.max) return section;
  const sourceIndex = Math.min(
    Math.max(0, Math.trunc(afterIndex)),
    Math.max(0, section.rows.length - 1),
  );
  const source = section.rows[sourceIndex];
  const next = [...section.rows];
  const usedRowIds = section.rows.flatMap((row) => (row.id ? [row.id] : []));
  next.splice(sourceIndex + 1, 0, {
    id: nextRowId(usedRowIds),
    kind: source?.kind ?? "shelf",
    slots: slotsForNewShelfRow(source),
    heightRatio: 1,
  });
  return { ...section, rows: normalizeRows(next) };
}

/** 删除某一层；删除后该分区剩余层重新均分高度。 */
export function removeShelfFromSection(
  section: CabinetSectionConfig,
  index: number,
): CabinetSectionConfig {
  if (section.rows.length <= CABINET_STRUCTURE_LIMITS.rowsPerSection.min) return section;
  return {
    ...section,
    rows: normalizeRows(section.rows.filter((_, rowIndex) => rowIndex !== index)),
  };
}

/** 改变同一分区内两层之间的隔板位置，保持相邻两层总和不变。 */
export function resizeRowBoundary(
  section: CabinetSectionConfig,
  index: number,
  delta: number,
): CabinetSectionConfig {
  if (index < 0 || index >= section.rows.length - 1) return section;
  const upper = section.rows[index];
  const lower = section.rows[index + 1];
  const total = upper.heightRatio + lower.heightRatio;
  const nextUpper = Math.min(
    total - CABINET_ROW_MIN_RATIO,
    Math.max(CABINET_ROW_MIN_RATIO, upper.heightRatio + delta),
  );
  const rows = section.rows.map((row, rowIndex) =>
    rowIndex === index
      ? { ...row, heightRatio: nextUpper }
      : rowIndex === index + 1
        ? { ...row, heightRatio: total - nextUpper }
        : row,
  );
  return { ...section, rows: normalizeRows(rows) };
}

/** 改变两个相邻分区的宽度，保持两边总和不变。 */
export function resizeSectionBoundary(
  sections: CabinetSectionConfig[],
  index: number,
  delta: number,
): CabinetSectionConfig[] {
  if (index < 0 || index >= sections.length - 1) return sections;
  const left = sections[index];
  const right = sections[index + 1];
  const total = left.widthRatio + right.widthRatio;
  const nextLeft = Math.min(
    total - CABINET_SECTION_MIN_RATIO,
    Math.max(CABINET_SECTION_MIN_RATIO, left.widthRatio + delta),
  );
  return sections.map((section, sectionIndex) =>
    sectionIndex === index
      ? { ...section, widthRatio: nextLeft }
      : sectionIndex === index + 1
        ? { ...section, widthRatio: total - nextLeft }
        : section,
  );
}
