/**
 * 柜子定义（`/new-cabinet`）的共享契约模型。
 *
 * 职责：把页面上的「模板 + 尺寸 + 分区结构 + 门/材质」转换成共享 `CabinetStructure`
 * （`guiwei.cabinet/2`），并承担创建/编辑请求组装、校验与错误文案。
 *
 * 约束：
 * - 结构生成/比例归一/规模上限只使用共享契约（`CABINET_STRUCTURE_LIMITS`、`validateStructure`），
 *   页面不复制一份容量或格位规则；格位数量由共享纯函数 `generateCells` 计算，仅用于展示。
 * - 容量没有写入语义：这里不计算件位占用，也不因容量阻止保存（ADR-131）。
 * - 新建与编辑共用同一份结构生成逻辑；编辑保留既有分区/行 id，避免结构 apply 把格位 key
 *   全部换掉导致物品迁移；显式 id 重复不由规整修复，继续交给共享结构校验报错。
 * - 不读取 store/mock；模板常量表达柜体领域默认值，不冒充服务端数据。
 */
import {
  CABINET_STRUCTURE_ID_PATTERN,
  CABINET_STRUCTURE_LIMITS,
  CABINET_STRUCTURE_SCHEMA,
  type CabinetDTO,
  type CabinetDoors,
  type CabinetMaterial,
  type CabinetPatchRequest,
  type CabinetStructure,
  type CabinetTemplate,
  type CabinetWriteRequest,
  validateStructure,
} from "@guiwei/shared";
import { generateCells } from "@guiwei/shared/pure";

import { isAppError } from "../../data/http/app-error";
import type {
  CabinetDefinitionState,
  DefinitionRow,
  DefinitionSection,
} from "./definition-types";
import {
  CABINET_ROW_MIN_RATIO,
  CABINET_SECTION_MIN_RATIO,
  clampDimensionCm,
  isDimensionPrecisionValid,
  normalizeRatios,
} from "./layout-sizing";

export type {
  CabinetDefinitionMaterial,
  CabinetDefinitionState,
  CabinetDefinitionTemplate,
  CabinetDefinitionTemplateId,
  DefinitionRow,
  DefinitionSection,
} from "./definition-types";

/** 结构生成器语义版本；与后端模板默认结构保持同一代。 */
export const CABINET_STRUCTURE_GENERATOR_VERSION = 1;

/** 仅用于格位数量展示的占位柜体 id；不写入请求，也不参与 cellKey。 */
const PREVIEW_CABINET_ID = "00000000-0000-7000-8000-000000000000";

/** 模板：名称/说明用于选择卡，尺寸与默认结构是创建柜体的初始值。 */
export interface CabinetTemplatePreset {
  readonly id: CabinetTemplate;
  readonly name: string;
  readonly caption: string;
  /** 列表插画变体（`IsoCabinet` 的本地视觉枚举，不是契约）。 */
  readonly glyph: "wardrobe" | "drawer" | "kitchen" | "bookshelf" | "shoe";
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly doors: CabinetDoors["type"];
  readonly material: CabinetMaterial["carcass"];
}

/** 模板默认结构：`[kind, slots]` 的简写；高度比例在生成时均分。 */
interface TemplateRowSpec {
  readonly kind: "shelf" | "drawer" | "hanging";
  readonly slots: number;
}

interface TemplateSectionSpec {
  readonly widthRatio: number;
  readonly rows: readonly TemplateRowSpec[];
}

type SectionPlan = readonly TemplateSectionSpec[];

const shelf = (slots = 2): TemplateRowSpec => ({ kind: "shelf", slots });
const drawer = (): TemplateRowSpec => ({ kind: "drawer", slots: 1 });
const hanging = (): TemplateRowSpec => ({ kind: "hanging", slots: 1 });

/** 模板默认分区；数值与后端 `defaultStructure` 的模板语义一致。 */
const TEMPLATE_PLANS: Readonly<Record<CabinetTemplate, SectionPlan>> = {
  wardrobe: [
    { widthRatio: 0.5, rows: [shelf(2), hanging()] },
    { widthRatio: 0.5, rows: [drawer(), drawer()] },
  ],
  drawer_unit: [{ widthRatio: 1, rows: [drawer(), drawer(), drawer()] }],
  wall_cabinet: [
    { widthRatio: 0.5, rows: [shelf(2)] },
    { widthRatio: 0.5, rows: [shelf(2)] },
  ],
  bookshelf: [
    { widthRatio: 1 / 3, rows: [shelf(3), shelf(3), shelf(3)] },
    { widthRatio: 1 / 3, rows: [shelf(3), shelf(3), shelf(3)] },
    { widthRatio: 1 / 3, rows: [shelf(3), shelf(3), shelf(3)] },
  ],
  shoe_rack: [
    { widthRatio: 0.5, rows: [shelf(), shelf()] },
    { widthRatio: 0.5, rows: [shelf(), shelf()] },
  ],
  custom: [{ widthRatio: 1, rows: [shelf()] }],
};

/** 可选模板（默认值的唯一来源）。 */
export const CABINET_TEMPLATE_PRESETS: readonly CabinetTemplatePreset[] = [
  { id: "wardrobe", name: "衣柜", caption: "挂衣 + 抽屉", glyph: "wardrobe", width: 180, height: 220, depth: 60, doors: "hinged", material: "cream" },
  { id: "drawer_unit", name: "抽屉柜", caption: "多抽屉收纳", glyph: "drawer", width: 110, height: 120, depth: 50, doors: "none", material: "oak" },
  { id: "wall_cabinet", name: "吊柜", caption: "厨房与囤货", glyph: "kitchen", width: 120, height: 90, depth: 35, doors: "hinged", material: "ash" },
  { id: "bookshelf", name: "书架", caption: "开放层板", glyph: "bookshelf", width: 90, height: 180, depth: 30, doors: "none", material: "walnut" },
  { id: "shoe_rack", name: "鞋柜", caption: "玄关鞋与随身物", glyph: "shoe", width: 120, height: 100, depth: 35, doors: "sliding", material: "cream" },
];

/** 门型选项（与共享 `CabinetDoors.type` 同源）。 */
export const CABINET_DOOR_OPTIONS: readonly { value: CabinetDoors["type"]; label: string }[] = [
  { value: "none", label: "无门" },
  { value: "hinged", label: "对开门" },
  { value: "sliding", label: "移门" },
];

/** 材质选项（柜体与门板同色；把手固定为金属）。 */
export const CABINET_MATERIAL_OPTIONS: readonly {
  value: CabinetMaterial["carcass"];
  label: string;
  color: string;
}[] = [
  { value: "cream", label: "奶白", color: "#EFE6D5" },
  { value: "oak", label: "橡木", color: "#C9A97C" },
  { value: "walnut", label: "胡桃", color: "#8B6544" },
  { value: "ash", label: "白蜡", color: "#D8D2C6" },
];

/** 取模板；未知 id 回落到衣柜，避免渲染空选择。 */
export function cabinetTemplatePreset(templateId: CabinetTemplate): CabinetTemplatePreset {
  return (
    CABINET_TEMPLATE_PRESETS.find((entry) => entry.id === templateId) ??
    CABINET_TEMPLATE_PRESETS[0]!
  );
}

/** 模板默认名称（切换模板时只在用户未改过名称时替换）。 */
export function defaultCabinetName(templateId: CabinetTemplate): string {
  return `新${cabinetTemplatePreset(templateId).name}`;
}

let sectionSequence = 0;

/** 生成柜子内唯一的分区 id；长度不超过共享契约的 16 字符上限。 */
function nextSectionId(): string {
  sectionSequence += 1;
  return `s${Date.now().toString(36).slice(-6)}${sectionSequence.toString(36)}`;
}

/** 把模板计划转换为表单分区（高度等分，id 本地稳定）。 */
function sectionsFromPlan(plan: SectionPlan): DefinitionSection[] {
  return plan.map((section) => {
    const heightRatio = 1 / section.rows.length;
    return {
      id: nextSectionId(),
      widthRatio: section.widthRatio,
      rows: section.rows.map((row, index) => ({
        id: `r${index}`,
        kind: row.kind,
        slots: row.kind === "hanging" ? 1 : row.slots,
        heightRatio,
      })),
    };
  });
}

/** 新建柜子的初始表单；`roomId` 由页面在房间列表就绪后补上。 */
export function createCabinetDefinition(roomId = ""): CabinetDefinitionState {
  const template = cabinetTemplatePreset("wardrobe");
  return {
    templateId: template.id,
    name: defaultCabinetName(template.id),
    roomId,
    width: template.width,
    height: template.height,
    depth: template.depth,
    doors: template.doors,
    material: template.material,
    generatorVersion: CABINET_STRUCTURE_GENERATOR_VERSION,
    sections: sectionsFromPlan(TEMPLATE_PLANS[template.id]),
  };
}

/** 切换模板：保留房间；名称仅在未修改默认值时更新；尺寸/门/材质回到模板默认。 */
export function applyCabinetTemplate(
  state: CabinetDefinitionState,
  templateId: CabinetTemplate,
): CabinetDefinitionState {
  const template = cabinetTemplatePreset(templateId);
  const keepName = state.name.trim() !== "" && state.name !== defaultCabinetName(state.templateId);
  return {
    ...state,
    templateId: template.id,
    name: keepName ? state.name : defaultCabinetName(template.id),
    width: template.width,
    height: template.height,
    depth: template.depth,
    doors: template.doors,
    material: template.material,
    sections: sectionsFromPlan(TEMPLATE_PLANS[template.id]),
  };
}

/** 尺寸约束来自共享结构 schema（不是页面自己发明的一套）。 */
export const CABINET_DIMENSION_LIMITS = {
  width: CABINET_STRUCTURE_LIMITS.widthCm,
  height: CABINET_STRUCTURE_LIMITS.heightCm,
  depth: CABINET_STRUCTURE_LIMITS.depthCm,
} as const;

/** 共享 id 模式允许的最大字符数。 */
const ROW_ID_MAX_LENGTH = 16;

/**
 * 为分区中缺少 id 的行补齐稳定 id。
 *
 * 先收集该分区全部显式 id，再让缺失行从 `r${rowIndex}` 起递增后缀，取第一个未被占用且符合
 * 共享 id 模式的候选。显式 id（即使彼此重复）原样保留，重复仍交由共享 `validateStructure`
 * 报错，不静默改名掩盖；同一输入始终得到同一结果。
 *
 * @param rows 分区内按顺序排列的层配置。
 * @returns 与 `rows` 等长的行 id 列表；显式 id 保持不变。
 */
function fillMissingRowIds(rows: readonly DefinitionRow[]): string[] {
  const used = new Set(rows.flatMap((row) => (row.id ? [row.id] : [])));
  return rows.map((row, rowIndex) => {
    if (row.id) return row.id;
    let attempt = 0;
    let id: string;
    do {
      const suffix = attempt === 0 ? "" : `-${attempt}`;
      id = `r${rowIndex}${suffix}`.slice(-ROW_ID_MAX_LENGTH);
      attempt += 1;
    } while (used.has(id) || !CABINET_STRUCTURE_ID_PATTERN.test(id));
    used.add(id);
    return id;
  });
}

/**
 * 分区/行/格位规整：只做比例归一、缺失行 id 补齐与格位/容量裁剪，不截断分区或层。
 *
 * 编辑器不产生越过共享规模的结构；若外部状态仍越过上限，保留元素交给共享
 * `validateStructure` 报告规模错误，避免保存时静默丢层。
 */
function normalizeSections(sections: readonly DefinitionSection[]): DefinitionSection[] {
  const safeSections = [...sections];
  const widthRatios = normalizeRatios(
    safeSections.map((section) => section.widthRatio),
    CABINET_SECTION_MIN_RATIO,
  );
  return safeSections.map((section, sectionIndex) => {
    const rows = section.rows;
    const heightRatios = normalizeRatios(
      rows.map((row) => row.heightRatio),
      CABINET_ROW_MIN_RATIO,
    );
    const rowIds = fillMissingRowIds(rows);
    return {
      id: section.id || `s${sectionIndex}`,
      widthRatio: widthRatios[sectionIndex]!,
      rows: rows.map((row, rowIndex) => ({
        ...row,
        id: rowIds[rowIndex]!,
        kind: row.kind,
        slots:
          row.kind === "hanging"
            ? 1
            : Math.min(
                CABINET_STRUCTURE_LIMITS.slotsPerRow.max,
                Math.max(CABINET_STRUCTURE_LIMITS.slotsPerRow.min, row.slots),
              ),
        capacity:
          row.capacity === undefined
            ? undefined
            : Math.min(
                CABINET_STRUCTURE_LIMITS.rowCapacityPoints.max,
                Math.max(CABINET_STRUCTURE_LIMITS.rowCapacityPoints.min, Math.round(row.capacity)),
              ),
        heightRatio: heightRatios[rowIndex]!,
      })),
    };
  });
}

/** 共享结构候选值：供 `validateStructure` 做与后端同源的校验。 */
export function cabinetStructureCandidate(state: CabinetDefinitionState): unknown {
  const sections = normalizeSections(state.sections);
  return {
    schema: CABINET_STRUCTURE_SCHEMA,
    generatorVersion: state.generatorVersion,
    template: state.templateId,
    dimsCm: {
      w: clampDimensionCm(
        state.width,
        CABINET_DIMENSION_LIMITS.width,
      ),
      h: clampDimensionCm(
        state.height,
        CABINET_DIMENSION_LIMITS.height,
      ),
      d: clampDimensionCm(
        state.depth,
        CABINET_DIMENSION_LIMITS.depth,
      ),
    },
    sections: sections.map((section) => ({
      id: section.id,
      widthRatio: section.widthRatio,
      rows: section.rows.map((row) => ({
        id: row.id,
        heightRatio: row.heightRatio,
        kind: row.kind,
        slots: row.slots,
        ...(row.capacity === undefined ? {} : { capacity: row.capacity }),
      })),
    })),
    doors: {
      type: state.doors,
      count: state.doors === "none" ? 1 : 2,
      handle: "edge",
    },
    material: {
      carcass: state.material,
      front: state.material,
      handle: "metal",
    },
    options: { showBackPanel: true, skirtingCm: 0 },
  };
}

/**
 * 生成合法的共享结构；结构不合法时返回 `null`（页面据此禁用保存并展示字段错误）。
 *
 * 注意：这里只做结构与规模合法性检查，不计算容量、不判断物品位置。
 */
export function cabinetStructureFromDefinition(
  state: CabinetDefinitionState,
): CabinetStructure | null {
  const candidate = cabinetStructureCandidate(state);
  const validation = validateStructure(candidate);
  if (!validation.ok) return null;
  return candidate as CabinetStructure;
}

/** 结构统计（分区/层/格位），仅展示用；格位来自共享 `generateCells`。 */
export function cabinetDefinitionStats(state: CabinetDefinitionState): {
  sections: number;
  rows: number;
  cells: number;
} {
  const structure = cabinetStructureFromDefinition(state);
  if (!structure) {
    return {
      sections: state.sections.length,
      rows: state.sections.reduce((sum, section) => sum + section.rows.length, 0),
      cells: 0,
    };
  }
  return {
    sections: structure.sections.length,
    rows: structure.sections.reduce((sum, section) => sum + section.rows.length, 0),
    cells: generateCells(PREVIEW_CABINET_ID, structure, 1).length,
  };
}

/** 整体尺寸字段名；用于逐字段错误与页面提示。 */
export type CabinetDimensionKey = "width" | "height" | "depth";

/** 整体尺寸的逐字段错误；没有错误的字段缺省。 */
export type CabinetDimensionErrors = Partial<Record<CabinetDimensionKey, string>>;

const DIMENSION_KEYS: readonly CabinetDimensionKey[] = ["width", "height", "depth"];
const DIMENSION_LABELS: Record<CabinetDimensionKey, string> = {
  width: "宽度",
  height: "高度",
  depth: "深度",
};

/**
 * 校验表单中的原始整体尺寸（cm），不经过候选结构的静默钳制。
 *
 * @param state 包含宽/高/深的表单状态；高度与宽度范围来自共享结构契约。
 * @returns 逐字段中文错误；越界、非有限或超过契约小数位时给出原因。
 */
export function cabinetDimensionErrors(
  state: Pick<CabinetDefinitionState, "width" | "height" | "depth">,
): CabinetDimensionErrors {
  const errors: CabinetDimensionErrors = {};
  for (const key of DIMENSION_KEYS) {
    const label = DIMENSION_LABELS[key];
    const limit = CABINET_DIMENSION_LIMITS[key];
    const value = state[key];
    if (!Number.isFinite(value)) {
      errors[key] = `${label}需填写有效数字`;
    } else if (value < limit.min || value > limit.max) {
      errors[key] = `${label}需在 ${limit.min}–${limit.max} cm 之间`;
    } else if (!isDimensionPrecisionValid(value, CABINET_STRUCTURE_LIMITS.dimensionDecimals)) {
      errors[key] = `${label}最多保留 ${CABINET_STRUCTURE_LIMITS.dimensionDecimals} 位小数`;
    }
  }
  return errors;
}

/** 表单校验：名称/房间 + 原始整体尺寸 + 共享结构校验；返回空数组表示可提交。 */
export function validateCabinetDefinition(state: CabinetDefinitionState): string[] {
  const errors: string[] = [];
  const name = state.name.trim();
  if (name.length === 0) errors.push("请填写柜子名称");
  else if ([...name].length > 40) errors.push("柜子名称最多 40 个字符");
  if (!state.roomId) errors.push("请选择柜子所在的房间");

  const dimensionErrors = cabinetDimensionErrors(state);
  for (const key of DIMENSION_KEYS) {
    const message = dimensionErrors[key];
    if (message) errors.push(message);
  }

  const candidate = cabinetStructureCandidate(state);
  const validation = validateStructure(candidate);
  if (!validation.ok) {
    for (const issue of validation.errors.slice(0, 4)) {
      errors.push(issue.path ? `${issue.path}：${issue.message}` : issue.message);
    }
  }
  return errors;
}

/** 新建请求（幂等键由 mutation 层传入）；结构以共享 schema 生成，服务端再次校验。 */
export function cabinetWriteRequest(state: CabinetDefinitionState): CabinetWriteRequest | null {
  const structure = cabinetStructureFromDefinition(state);
  if (!structure) return null;
  return {
    roomId: state.roomId,
    name: state.name.trim(),
    template: state.templateId,
    structure,
  };
}

/** 编辑请求：只包含变化的柜体属性（结构走 apply 端点）。 */
export function cabinetPatchRequest(
  state: CabinetDefinitionState,
  original: CabinetDTO,
): CabinetPatchRequest | null {
  const patch: CabinetPatchRequest = {};
  const name = state.name.trim();
  if (name !== original.name) patch.name = name;
  if (state.roomId !== original.roomId) patch.roomId = state.roomId;
  if (state.templateId !== original.template) patch.template = state.templateId;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** 编辑时结构是否变化（比较共享结构 JSON；未变则不产生 structure apply）。 */
export function isCabinetStructureDirty(
  state: CabinetDefinitionState,
  original: CabinetDTO,
): boolean {
  const structure = cabinetStructureFromDefinition(state);
  if (!structure) return false;
  return JSON.stringify(structure) !== JSON.stringify(original.structure);
}

/** 共享柜体 DTO → 编辑表单；保留原分区/行 id 与结构生成器版本。 */
export function cabinetDefinitionFromDto(cabinet: CabinetDTO): CabinetDefinitionState {
  const doors = cabinet.structure.doors.type;
  return {
    templateId: cabinet.template,
    name: cabinet.name,
    roomId: cabinet.roomId,
    width: cabinet.structure.dimsCm.w,
    height: cabinet.structure.dimsCm.h,
    depth: cabinet.structure.dimsCm.d,
    doors,
    material: cabinet.structure.material.carcass,
    generatorVersion: cabinet.structure.generatorVersion,
    sections: cabinet.structure.sections.map((section) => ({
      id: section.id,
      widthRatio: section.widthRatio,
      rows: section.rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        slots: row.slots,
        heightRatio: row.heightRatio,
        ...(row.capacity === undefined ? {} : { capacity: row.capacity }),
      })),
    })),
  };
}

/** 创建成功后的真实柜体路由。 */
export function cabinetDetailPath(cabinetId: string): string {
  return `/cabinets/${encodeURIComponent(cabinetId)}`;
}

/** 柜子写失败的领域文案：按稳定错误码解释，未知错误不泄露内部信息。 */
export function describeCabinetWriteError(error: unknown): string {
  if (isAppError(error)) {
    switch (error.code) {
      case "CONFLICT":
      case "STRUCTURE_CONFLICT":
        return "家人刚修改过这个柜子，请重新打开后再保存";
      case "STRUCTURE_INVALID":
      case "STRUCTURE_ID_INVALID":
      case "STRUCTURE_TOO_LARGE":
        return "柜体结构不合法，请调整分区或层数后重试";
      case "VALIDATION_FAILED":
        return error.fieldErrors?.[0]?.message ?? "柜子信息不完整，请检查名称与尺寸";
      case "FORBIDDEN":
        return "只有编辑成员可以新建或修改柜子";
      case "NOT_FOUND":
        return "房间或柜子不存在，可能已被家人删除";
      case "PRECONDITION_REQUIRED":
        return "柜子信息已变化，请重新打开后再保存";
      case "RATE_LIMITED":
        return "操作太频繁，请稍后再试";
      default:
        break;
    }
    if (error.isNetworkError) return "网络连接失败，请检查后重试";
    return error.title || "操作没有完成，请重试";
  }
  return "操作没有完成，请重试";
}

/** 页面聚合状态：房间/编辑数据加载失败时页面态可读，而不是渲染半空表单。 */
export type CabinetDefinitionPageState = "loading" | "ready" | "empty" | "error";

/** 由房间列表与编辑查询推导页面状态（纯函数，便于组件测试）。 */
export function resolveDefinitionPageState(input: {
  editing: boolean;
  roomsPending: boolean;
  roomsError: unknown;
  roomCount: number;
  editPending: boolean;
  editError: unknown;
}): CabinetDefinitionPageState {
  if (input.roomsPending || (input.editing && input.editPending)) return "loading";
  if (input.roomsError || (input.editing && input.editError)) return "error";
  if (!input.editing && input.roomCount === 0) return "empty";
  return "ready";
}

/** 房间为空时的引导文案（不伪造房间，也不允许无房间创建）。 */
export function emptyRoomsGuidance(): { title: string; description: string } {
  return {
    title: "还没有房间",
    description: "柜子要放进一个房间。先建一个房间，再回来定义柜子。",
  };
}
