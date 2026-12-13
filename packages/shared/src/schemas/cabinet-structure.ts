/**
 * 柜体结构值对象 schema（`guiwei.cabinet/2`）。
 *
 * 职责：定义柜体参数化结构的唯一机器可读契约——模板、物理尺寸、分区/行/格数、门型、材质与选项，
 * 并在 schema 层校验比例、规模与稳定 id 规则；`generateCells`、结构编辑预览与服务端 apply 共用本 schema。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.4（CabinetStructure）与
 * `docs/architecture/backend/placement-and-capacity.md` §4.2（结构 JSON 与校验边界）。
 *
 * 约束：
 * - 尺寸单位 cm，w/h 30–300、d 15–100，最多 1 位小数；比例 0–1 归一化，和 = 1（容差 ±0.001）；
 * - 分区 1–4、每分区行 1–12、每行格位 1–4（hanging 固定 1）、行总数 ≤20、格位总数 ≤200；
 * - 分区/行 id 由 `^[a-z0-9_-]{1,16}$` 约束且创建后不可复用：`cell_key` 稳定性依赖这些 id；
 * - 模板不构成校验豁免：保存的任意结构都必须独立合法。
 */
import { z } from 'zod';

import '../zod-config.js';

import { CellKind, CabinetTemplate } from '../enums.js';
import { FieldError } from './common.js';

/** 结构契约标识；不兼容变更才更换标识。 */
export const CABINET_STRUCTURE_SCHEMA = 'guiwei.cabinet/2';

/** 分区/行稳定 id 模式：小写字母、数字、下划线、连字符，1–16 字符。 */
export const CABINET_STRUCTURE_ID_PATTERN = /^[a-z0-9_-]{1,16}$/;

/** 结构校验边界；服务端校验、编辑器即时校验与测试夹具共用同一组数值。 */
export const CABINET_STRUCTURE_LIMITS = {
  /** 柜体宽 w 的范围（cm）。 */
  widthCm: { min: 30, max: 300 },
  /** 柜体高 h 的范围（cm）。 */
  heightCm: { min: 30, max: 300 },
  /** 柜体深 d 的范围（cm）。 */
  depthCm: { min: 15, max: 100 },
  /** 尺寸最多保留的小数位。 */
  dimensionDecimals: 1,
  /** 分区数量范围。 */
  sections: { min: 1, max: 4 },
  /** 每分区行数范围。 */
  rowsPerSection: { min: 1, max: 12 },
  /** 每行格位数范围。 */
  slotsPerRow: { min: 1, max: 4 },
  /** 行级容量覆盖件位范围。 */
  rowCapacityPoints: { min: 1, max: 20 },
  /** 行总数上限。 */
  totalRows: 20,
  /** 格位总数上限。 */
  totalCells: 200,
  /** 比例之和容差。 */
  ratioTolerance: 0.001,
} as const;

/** 单行 schema：稳定 id、高度比例、格位类型、格数与可选容量覆盖。 */
export const CabinetStructureRow = z.object({
  /** 行稳定 id；创建后不随插入/排序改变，是 cellKey 稳定性的一部分。 */
  id: z
    .string()
    .regex(CABINET_STRUCTURE_ID_PATTERN, '行 id 必须为 1–16 位小写字母、数字、下划线或连字符'),
  /** 该行高度占分区高度的比例（0–1，正数；同分区各行之和 = 1 ± 0.001）。 */
  heightRatio: z.number().positive(),
  /** 格位类型：层板 / 抽屉 / 挂衣区。 */
  kind: CellKind,
  /** 该行横向格位数（1–4；hanging 固定 1）。 */
  slots: z.number().int().min(1).max(4),
  /** 该行格位的默认件位容量覆盖；缺省按 `kind` 取默认值。 */
  capacity: z.number().int().min(1).max(20).optional(),
});
/** {@link CabinetStructureRow} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetStructureRow = z.infer<typeof CabinetStructureRow>;

/** 单分区 schema：稳定 id、宽度比例与行集合。 */
export const CabinetStructureSection = z.object({
  /** 分区稳定 id；整个柜体内唯一，是 cellKey 前缀的一部分。 */
  id: z
    .string()
    .regex(CABINET_STRUCTURE_ID_PATTERN, '分区 id 必须为 1–16 位小写字母、数字、下划线或连字符'),
  /** 该分区宽度占柜体宽度的比例（0–1，正数；所有分区之和 = 1 ± 0.001）。 */
  widthRatio: z.number().positive(),
  /** 分区内的行（1–12 行；各自 heightRatio 之和 = 1 ± 0.001）。 */
  rows: z.array(CabinetStructureRow).min(1).max(12),
});
/** {@link CabinetStructureSection} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetStructureSection = z.infer<typeof CabinetStructureSection>;

/** 门型 schema：类型、扇数、把手样式与开启角度。 */
export const CabinetDoors = z.object({
  /** 门型：无门 / 平开 / 推拉。 */
  type: z.enum(['none', 'hinged', 'sliding']),
  /** 门扇数（1–4）。 */
  count: z.number().int().min(1).max(4),
  /** 把手样式；缺省 `edge`（隐藏边拉手）。 */
  handle: z.enum(['edge', 'bar', 'knob', 'none']).default('edge'),
  /** 平开门开启角度（60–120 度，仅渲染使用）。 */
  openAngleDeg: z.number().int().min(60).max(120).optional(),
});
/** {@link CabinetDoors} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetDoors = z.infer<typeof CabinetDoors>;

/** 材质 schema：柜体/门板饰面与把手材质；只影响渲染，不影响尺寸计算。 */
export const CabinetMaterial = z.object({
  /** 柜体饰面。 */
  carcass: z.enum(['cream', 'oak', 'walnut', 'ash']),
  /** 门板饰面。 */
  front: z.enum(['cream', 'oak', 'walnut', 'ash']),
  /** 把手材质。 */
  handle: z.enum(['metal', 'wood', 'none']),
});
/** {@link CabinetMaterial} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetMaterial = z.infer<typeof CabinetMaterial>;

/** 渲染选项 schema：背板与踢脚线；踢脚线高度单位 cm。 */
export const CabinetOptions = z.object({
  /** 是否显示背板。 */
  showBackPanel: z.boolean().default(true),
  /** 踢脚线高度（cm，0–20）。 */
  skirtingCm: z.number().min(0).max(20).default(0),
});
/** {@link CabinetOptions} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetOptions = z.infer<typeof CabinetOptions>;

/** 尺寸字段工厂：范围约束 + 最多 1 位小数。 */
function dimensionCm(min: number, max: number) {
  return z
    .number()
    .min(min)
    .max(max)
    .refine(
      (value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9,
      '尺寸最多保留 1 位小数',
    );
}

/**
 * 柜体结构的基础对象 schema（未附加比例/规模等语义 refine）。
 *
 * @remarks 域 DTO 需要复用字段（如只取 `template`）时使用本对象的 `.shape`；
 * 需要完整合法性的场景使用 {@link CabinetStructure}。
 */
export const CabinetStructureShape = z.object({
  /** 结构契约标识；固定为 {@link CABINET_STRUCTURE_SCHEMA}。 */
  schema: z.literal(CABINET_STRUCTURE_SCHEMA),
  /** 结构生成器语义版本；生成算法变更时递增，服务端 `generator_version` 是其镜像列。 */
  generatorVersion: z.number().int().min(1),
  /** 柜体模板；只影响新建默认结构，不构成校验豁免。 */
  template: CabinetTemplate,
  /** 物理尺寸（cm）：宽 w、高 h、深 d。 */
  dimsCm: z.object({
    /** 宽（cm，30–300，1 位小数）。 */
    w: dimensionCm(30, 300),
    /** 高（cm，30–300，1 位小数）。 */
    h: dimensionCm(30, 300),
    /** 深（cm，15–100，1 位小数）。 */
    d: dimensionCm(15, 100),
  }),
  /** 横向分区（1–4 个）。 */
  sections: z.array(CabinetStructureSection).min(1).max(4),
  /** 门型。 */
  doors: CabinetDoors,
  /** 材质。 */
  material: CabinetMaterial,
  /** 渲染选项；缺省值由 schema 补齐。 */
  options: CabinetOptions.default({ showBackPanel: true, skirtingCm: 0 }),
});
/** {@link CabinetStructureShape} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetStructureShape = z.infer<typeof CabinetStructureShape>;

/**
 * 柜体结构完整 schema（含比例之和、规模上限、id 唯一性与挂衣格位规则）。
 *
 * 端点引用：`POST /cabinets`、`GET /cabinets/:id`、`POST /cabinets/:id/structure/validate`、
 * `PUT /cabinets/:id/structure`、`GET /cabinets/:id/scene`。校验失败映射 422 `STRUCTURE_INVALID`
 * 或 422 `STRUCTURE_TOO_LARGE`；id 问题映射 422 `STRUCTURE_ID_INVALID`。
 */
export const CabinetStructure = CabinetStructureShape.superRefine((structure, context) => {
  const tolerance = CABINET_STRUCTURE_LIMITS.ratioTolerance;

  const widthRatioSum = structure.sections.reduce((sum, section) => sum + section.widthRatio, 0);
  if (Math.abs(widthRatioSum - 1) > tolerance) {
    context.addIssue({
      code: 'custom',
      path: ['sections'],
      message: `分区宽度比例之和必须为 1（±${tolerance}），当前为 ${widthRatioSum}`,
    });
  }

  const sectionIds = new Set<string>();
  structure.sections.forEach((section, sectionIndex) => {
    if (sectionIds.has(section.id)) {
      context.addIssue({
        code: 'custom',
        path: ['sections', sectionIndex, 'id'],
        message: `分区 id「${section.id}」重复；分区 id 在柜体内必须唯一`,
      });
    }
    sectionIds.add(section.id);

    const heightRatioSum = section.rows.reduce((sum, row) => sum + row.heightRatio, 0);
    if (Math.abs(heightRatioSum - 1) > tolerance) {
      context.addIssue({
        code: 'custom',
        path: ['sections', sectionIndex, 'rows'],
        message: `分区「${section.id}」的行高度比例之和必须为 1（±${tolerance}），当前为 ${heightRatioSum}`,
      });
    }

    const rowIds = new Set<string>();
    section.rows.forEach((row, rowIndex) => {
      if (rowIds.has(row.id)) {
        context.addIssue({
          code: 'custom',
          path: ['sections', sectionIndex, 'rows', rowIndex, 'id'],
          message: `行 id「${row.id}」重复；同一分区内行 id 必须唯一`,
        });
      }
      rowIds.add(row.id);

      if (row.kind === 'hanging' && row.slots !== 1) {
        context.addIssue({
          code: 'custom',
          path: ['sections', sectionIndex, 'rows', rowIndex, 'slots'],
          message: '挂衣区的格数必须为 1',
        });
      }
    });
  });

  const totalRows = structure.sections.reduce((sum, section) => sum + section.rows.length, 0);
  if (totalRows > CABINET_STRUCTURE_LIMITS.totalRows) {
    context.addIssue({
      code: 'custom',
      path: ['sections'],
      message: `行总数 ${totalRows} 超过上限 ${CABINET_STRUCTURE_LIMITS.totalRows}`,
    });
  }

  const totalCells = structure.sections.reduce(
    (sum, section) => sum + section.rows.reduce((rowSum, row) => rowSum + row.slots, 0),
    0,
  );
  if (totalCells > CABINET_STRUCTURE_LIMITS.totalCells) {
    context.addIssue({
      code: 'custom',
      path: ['sections'],
      message: `格位总数 ${totalCells} 超过上限 ${CABINET_STRUCTURE_LIMITS.totalCells}`,
    });
  }
});
/** {@link CabinetStructure} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetStructure = z.infer<typeof CabinetStructure>;

/** 结构统计：分区数、行总数、格位总数；用于迁移影响评估与规模门禁。 */
export interface StructureStats {
  /** 分区数量。 */
  readonly sections: number;
  /** 行总数。 */
  readonly rows: number;
  /** 格位总数（Σ行格数）。 */
  readonly cells: number;
}

/** 结构校验结果；`errors` 为字段级问题（路径 + 中文说明），`ok=false` 时不得写入。 */
export interface StructureValidation {
  /** 结构是否合法。 */
  readonly ok: boolean;
  /** 字段级错误；合法时为空数组。 */
  readonly errors: readonly FieldError[];
  /** 结构统计；无法解析出基础形状时各项为 0。 */
  readonly stats: StructureStats;
}

/** 统计合法结构的分区/行/格位数量。 */
function statsOf(structure: CabinetStructureShape): StructureStats {
  const rows = structure.sections.reduce((sum, section) => sum + section.rows.length, 0);
  const cells = structure.sections.reduce(
    (sum, section) => sum + section.rows.reduce((rowSum, row) => rowSum + row.slots, 0),
    0,
  );
  return { sections: structure.sections.length, rows, cells };
}

/**
 * 校验任意输入是否为合法柜体结构。
 *
 * @param input 来自请求体、编辑器或数据库的未知值。
 * @returns `ok` 与字段级错误；`stats` 在基础形状可解析时给出分区/行/格位数量。
 * @remarks 与 `POST /cabinets/:id/structure/validate` 使用同一份规则，禁止出现「validate 通过、apply 拒绝」的规则分叉。
 */
export function validateStructure(input: unknown): StructureValidation {
  const parsed = CabinetStructure.safeParse(input);
  if (parsed.success) {
    return { ok: true, errors: [], stats: statsOf(parsed.data) };
  }

  const errors = parsed.error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
  const shape = CabinetStructureShape.safeParse(input);
  const stats = shape.success ? statsOf(shape.data) : { sections: 0, rows: 0, cells: 0 };
  return { ok: false, errors, stats };
}
