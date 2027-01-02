/**
 * 标签模板、介质档案、渲染预览、批量预检与打印记录 DTO（共享契约唯一源）。
 *
 * 职责：定义标签域 18 端点中的模板/预览/渲染/批量/记录相关请求与响应 schema，
 * 以及模板 `spec`（含 `media` 介质档案子对象）的完整结构；服务端校验、OpenAPI 生成、
 * 前端类型与测试都从这里消费，禁止第二套模板结构。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（模板 spec 与介质档案）、
 * §7.19（端点/DTO）；`docs/design/pages/label-template-editor.md`（字段与校验）。
 *
 * 边界：只表达结构与取值约束；布局坐标、容量、字号换算、字体覆盖、渲染像素与
 * “介质尺寸与预设是否对应”等业务校验在服务端 `labels` 模块实现，本文件不复制算法。
 *
 * 关键不变量：
 * - 标签仅支持 40×30 毫米（320×240 dots，默认）与 60×40 毫米（480×320 dots）两种画布，整数 dots；
 *   尺寸与介质预设必须成对（40×30↔media-40x30-gap、60×40↔media-60x40-gap）；`media.print.widthMm/heightMm`
 *   只用于打印指引，不参与渲染像素与 renderKey；
 * - 系统模板 `familyId=null` 且只读；`minimal` 版式只允许名称 + 短码 + QR（其余槽位必须关闭）；
 * - 打印记录只追加；`templateSnapshot`/`fieldsSnapshot` 是写入时冻结副本，模板删除后仍可展示；
 *   记录读取当前两种 `LabelTemplateSpec` 格式（保留既有 60×40 记录与快照），不解析其它旧尺寸或旧介质快照。
 * - 请求中的 `locationPrint`（缺省 `auto`）只驱动字段快照的位置文本，不写入模板 spec/实体位置，
 *   也不改变 `LabelFieldsSnapshot` 结构；模板示例预览（无真实 `sampleCodeId`）忽略该参数。
 */
import { z } from 'zod';

import '../zod-config.js';

import {
  LabelEntityType,
  LabelLayout,
  LabelLocationPrint,
  LabelMaterial,
  LabelMediaPresetId,
  LabelPaper,
  LabelPrintAction,
  LabelTemplateKind,
  LabelVariant,
} from '../enums.js';
import { calibratedMmFromDots } from '../pure/label-media.js';
import { Id, Timestamp } from './common.js';

/** 画布 DPI（固定 203）。 */
export const LABEL_DPI = 203;

/** 安全边（dots）：16 dots = 2.0mm，内容不得进入。 */
export const LABEL_SAFE_MARGIN_DOTS = 16;

/** 默认标签宽度（dots）：40mm × 8 dots/mm。 */
export const LABEL_DEFAULT_WIDTH_DOTS = 320;

/** 默认标签高度（dots）：30mm × 8 dots/mm。 */
export const LABEL_DEFAULT_HEIGHT_DOTS = 240;

/** 默认标签画布尺寸（dots）：40×30 毫米（新建模板与无家庭默认时的系统默认尺寸）。 */
export const DEFAULT_LABEL_SIZE_DOTS = Object.freeze({
  widthDots: LABEL_DEFAULT_WIDTH_DOTS,
  heightDots: LABEL_DEFAULT_HEIGHT_DOTS,
});

/** 支持的标签尺寸预设（dots）；40×30 为默认，60×40 保留。 */
export const LABEL_SIZE_PRESETS = Object.freeze([
  { presetId: 'size-40x30', widthDots: LABEL_DEFAULT_WIDTH_DOTS, heightDots: LABEL_DEFAULT_HEIGHT_DOTS },
  { presetId: 'size-60x40', widthDots: 480, heightDots: 320 },
] as const);

/** 尺寸预设（dots）的 TypeScript 类型。 */
export type LabelSizePreset = (typeof LABEL_SIZE_PRESETS)[number];

/** 支持的介质预设（只影响打印指引/校验，无表）：40×30 与 60×40 毫米缝标。 */
export const MEDIA_PRESETS = Object.freeze([
  { presetId: 'media-40x30-gap', widthMm: 40, heightMm: 30, paper: 'gap' },
  { presetId: 'media-60x40-gap', widthMm: 60, heightMm: 40, paper: 'gap' },
] as const);

/** 介质预设（mm）的 TypeScript 类型。 */
export type LabelMediaPreset = (typeof MEDIA_PRESETS)[number];

/**
 * 按标签尺寸查找支持的尺寸预设。
 *
 * @param widthDots 标签宽（dots）。
 * @param heightDots 标签高（dots）。
 * @returns 命中的尺寸预设；不支持返回 `undefined`。
 */
export function labelSizePresetFor(widthDots: number, heightDots: number): LabelSizePreset | undefined {
  return LABEL_SIZE_PRESETS.find((preset) => preset.widthDots === widthDots && preset.heightDots === heightDots);
}

/**
 * 按标签尺寸查找配对介质预设。
 *
 * @param widthDots 标签宽（dots）。
 * @param heightDots 标签高（dots）。
 * @returns 命中尺寸对应的介质预设；不支持返回 `undefined`。
 * @remarks 40×30 → media-40x30-gap；60×40 → media-60x40-gap。
 */
export function labelMediaPresetFor(widthDots: number, heightDots: number): LabelMediaPreset | undefined {
  const widthMm = widthDots / 8;
  const heightMm = heightDots / 8;
  return MEDIA_PRESETS.find((preset) => preset.widthMm === widthMm && preset.heightMm === heightMm);
}

/**
 * 打印指引宽高允许范围（mm，1 位小数）：由两种支持尺寸 × 校准修正上下限（±100‰）派生。
 *
 * @remarks 指引值是「标称 mm × (1 + permille/1000)」的校准后结果；覆盖 40×30 与 60×40 的完整
 * 校准区间：宽 36.0–66.0mm、高 27.0–44.0mm。具体尺寸的 ±10% 区间由 `spec-policy` 的
 * ±0.05mm 派生值校验按模板尺寸拦截，共享结构层保留两尺寸的并集范围。
 */
export const LABEL_PRINT_GUIDE_MM_LIMITS = Object.freeze({
  widthMm: Object.freeze({
    min: Math.min(...LABEL_SIZE_PRESETS.map((preset) => calibratedMmFromDots(preset.widthDots, -100))),
    max: Math.max(...LABEL_SIZE_PRESETS.map((preset) => calibratedMmFromDots(preset.widthDots, 100))),
  }),
  heightMm: Object.freeze({
    min: Math.min(...LABEL_SIZE_PRESETS.map((preset) => calibratedMmFromDots(preset.heightDots, -100))),
    max: Math.max(...LABEL_SIZE_PRESETS.map((preset) => calibratedMmFromDots(preset.heightDots, 100))),
  }),
});

/** 介质打印指引：宽高（mm，1 位小数）+ 校准修正（permille，-100..100）。 */
export const LabelMediaPrint = z.strictObject({
  /** 指引中在汉码 App 输入的标签宽（mm，= 标称 mm × 校准修正，1 位小数；范围见 {@link LABEL_PRINT_GUIDE_MM_LIMITS}）。 */
  widthMm: z.number().min(LABEL_PRINT_GUIDE_MM_LIMITS.widthMm.min).max(LABEL_PRINT_GUIDE_MM_LIMITS.widthMm.max),
  /** 指引中在汉码 App 输入的标签高（mm，1 位小数；范围见 {@link LABEL_PRINT_GUIDE_MM_LIMITS}）。 */
  heightMm: z
    .number()
    .min(LABEL_PRINT_GUIDE_MM_LIMITS.heightMm.min)
    .max(LABEL_PRINT_GUIDE_MM_LIMITS.heightMm.max),
  /** 宽度修正（千分比）：-100..100（±10%），来自首张测量协议，最多修正 2 次。 */
  widthCorrectionPermille: z.number().int().min(-100).max(100).default(0),
  /** 高度修正（千分比）：-100..100。 */
  heightCorrectionPermille: z.number().int().min(-100).max(100).default(0),
});
/** {@link LabelMediaPrint} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelMediaPrint = z.infer<typeof LabelMediaPrint>;

/**
 * 介质档案：模板 `spec.media` 内嵌子对象（**不建表、不设端点**）。
 *
 * @remarks 介质/校准不进 `renderKey`、不改变渲染字节；`offsetDots` 仅记录/排障。
 */
export const LabelMediaProfile = z.strictObject({
  /** 介质预设 id（40×30 / 60×40 缝标，必须与模板尺寸成对）。 */
  presetId: LabelMediaPresetId,
  /** 纸张形态：缝标 / 连续纸。 */
  paper: LabelPaper.default('gap'),
  /** 材质：热敏 / 合成（只影响提示）。 */
  material: LabelMaterial.default('thermal'),
  /** 打印指引数值与校准修正。 */
  print: LabelMediaPrint,
  /** 走纸偏移记录（dots，-24..24）；不参与渲染与 renderKey。 */
  offsetDots: z
    .strictObject({
      x: z.number().int().min(-24).max(24).default(0),
      y: z.number().int().min(-24).max(24).default(0),
    })
    .default({ x: 0, y: 0 }),
  /** 最近校准时间（ISO-8601 UTC，可空）。 */
  calibratedAt: Timestamp.nullable().default(null),
  /** 校准备注（≤120 字符，可空串）。 */
  note: z.string().max(120).default(''),
});
/** {@link LabelMediaProfile} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelMediaProfile = z.infer<typeof LabelMediaProfile>;

/** 字号步进为 0.5pt；越小越不可读，具体阈值警告由服务端判定。 */
const FontSize = z.number().min(5).max(9).multipleOf(0.5);

/** 文本对齐。 */
const TextAlign = z.enum(['left', 'center']);

/** 名称槽位（必开，50% 以上容量只给名称）。 */
export const LabelNameField = z.strictObject({
  /** 固定开启；名称是标签主信息。 */
  enabled: z.literal(true).default(true),
  /** 字号（pt）：6–9，字段缺省 7；系统模板为 8。 */
  sizePt: FontSize.default(7),
  /** 最大行数：1–4，默认 3。 */
  maxLines: z.number().int().min(1).max(4).default(3),
  /** 对齐。 */
  align: TextAlign.default('left'),
});
/** {@link LabelNameField} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelNameField = z.infer<typeof LabelNameField>;

/** 位置槽位（默认开；空值隐藏）。 */
export const LabelLocationField = z.strictObject({
  /** 是否启用（默认开）。 */
  enabled: z.boolean().default(true),
  /** 字号（pt）：5–8，字段缺省 6；系统模板为 6.5。 */
  sizePt: FontSize.default(6),
  /** 最大行数：1–2，默认 2。 */
  maxLines: z.number().int().min(1).max(2).default(2),
  /** 对齐。 */
  align: TextAlign.default('left'),
});
/** {@link LabelLocationField} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelLocationField = z.infer<typeof LabelLocationField>;

/** meta 槽位（container=颜色名、item=家庭名；字段缺省关闭；系统 container 模板开启，item 模板保持关闭）。 */
export const LabelMetaField = z.strictObject({
  /** 是否启用。 */
  enabled: z.boolean().default(false),
  /** 字号（pt）：5–6，默认 5.5。 */
  sizePt: FontSize.default(5.5),
});
/** {@link LabelMetaField} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelMetaField = z.infer<typeof LabelMetaField>;

/** footer 槽位（静态文本默认关；≤24 显示列）。 */
export const LabelFooterField = z.strictObject({
  /** 是否启用。 */
  enabled: z.boolean().default(false),
  /** 静态文本（≤24 显示列，空串表示不显示）。 */
  text: z.string().max(24).default(''),
  /** 字号（pt）：5–6，默认 5.5。 */
  sizePt: FontSize.default(5.5),
});
/** {@link LabelFooterField} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelFooterField = z.infer<typeof LabelFooterField>;

/** 模板字段槽位集合；`spec` 不存任意 x/y，坐标由服务端布局函数按尺寸计算。 */
export const LabelFields = z.strictObject({
  /** 名称（必开）。 */
  name: LabelNameField.default({
    enabled: true,
    sizePt: 7,
    maxLines: 3,
    align: 'left',
  }),
  /** 位置（默认开）。 */
  location: LabelLocationField.default({
    enabled: true,
    sizePt: 6,
    maxLines: 2,
    align: 'left',
  }),
  /** meta（container=颜色名、item=家庭名；字段缺省关闭，系统 container 模板开启）。 */
  meta: LabelMetaField.default({ enabled: false, sizePt: 5.5 }),
  /** footer 静态文本。 */
  footer: LabelFooterField.default({ enabled: false, text: '', sizePt: 5.5 }),
  /** 分隔线（minimal 下必须关闭）。 */
  separator: z.boolean().default(false),
});
/** {@link LabelFields} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelFields = z.infer<typeof LabelFields>;

/** 模板 `spec`：全部整数 dots；`format`/`dpi` 固定；`media` 为介质档案（不参与 renderKey）。 */
export const LabelTemplateSpec = z.strictObject({
  /** spec 格式版本，固定 1。 */
  format: z.literal(1),
  /** 固定 203dpi。 */
  dpi: z.literal(203),
  /** 模板种类（与实体类型一致，创建后不可改）。 */
  kind: LabelTemplateKind,
  /** 版式：standard / minimal。 */
  layout: LabelLayout,
  /** 画布尺寸（整数 dots）：仅允许 40×30 = 320×240 或 60×40 = 480×320，宽高成对。 */
  size: z.strictObject({
    /** 宽（dots）：40×30 为 320，60×40 为 480。 */
    widthDots: z.union([z.literal(320), z.literal(480)], {
      error: '标签宽度仅支持 320（40mm）或 480（60mm）dots',
    }),
    /** 高（dots）：40×30 为 240，60×40 为 320。 */
    heightDots: z.union([z.literal(240), z.literal(320)], {
      error: '标签高度仅支持 240（30mm）或 320（40mm）dots',
    }),
  }),
  /** 介质档案（内嵌，无新表）。 */
  media: LabelMediaProfile,
  /** 槽位配置。 */
  fields: LabelFields,
}).superRefine((spec, context) => {
  if (labelSizePresetFor(spec.size.widthDots, spec.size.heightDots) === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['size'],
      message: '标签尺寸仅支持 40×30 毫米（320×240 dots）或 60×40 毫米（480×320 dots）',
    });
    return;
  }
  const expected = labelMediaPresetFor(spec.size.widthDots, spec.size.heightDots);
  if (expected?.presetId !== spec.media.presetId) {
    context.addIssue({
      code: 'custom',
      path: ['media', 'presetId'],
      message: '介质预设必须与标签尺寸成对：40×30 用 media-40x30-gap，60×40 用 media-60x40-gap',
    });
  }
});
/** {@link LabelTemplateSpec} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelTemplateSpec = z.infer<typeof LabelTemplateSpec>;

/** 模板视图（系统 + 家庭模板同一形状；`familyId=null` 表示系统模板）。 */
export const LabelTemplateView = z.object({
  /** 模板 id。 */
  id: Id,
  /** 所属家庭；系统模板为 `null`。 */
  familyId: Id.nullable(),
  /** 模板种类。 */
  kind: LabelTemplateKind,
  /** 模板名称（家庭内唯一，1–60 字符）。 */
  name: z.string().min(1).max(60),
  /** 服务端规范化后的 spec。 */
  spec: LabelTemplateSpec,
  /** 是否为该 kind 的家庭默认模板；系统模板恒 `false`。 */
  isDefault: z.boolean(),
  /** 系统模板标记（只读）。 */
  system: z.boolean(),
  /** 创建时间。 */
  createdAt: Timestamp,
  /** 更新时间。 */
  updatedAt: Timestamp,
});
/** {@link LabelTemplateView} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelTemplateView = z.infer<typeof LabelTemplateView>;

/** 模板列表响应（系统在前、家庭在后，默认模板已标记）。 */
export const LabelTemplateListResponse = z.object({
  /** 模板列表。 */
  items: z.array(LabelTemplateView),
});
/** {@link LabelTemplateListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelTemplateListResponse = z.infer<typeof LabelTemplateListResponse>;

/** 模板列表查询：按 kind 过滤。 */
export const LabelTemplateListQuery = z.strictObject({
  /** 种类过滤（可选）。 */
  kind: LabelTemplateKind.optional(),
});
/** {@link LabelTemplateListQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelTemplateListQuery = z.infer<typeof LabelTemplateListQuery>;

/** 新建模板请求：`spec` 与 `copyFromId` 至少给一个；UI 唯一路径是复制系统/家庭模板。 */
export const CreateLabelTemplateRequest = z
  .strictObject({
    /** 模板种类（必填，创建后不可改）。 */
    kind: LabelTemplateKind,
    /** 模板名称（可选；复制时自动生成“副本/N”）。 */
    name: z.string().trim().min(1).max(60).optional(),
    /** 完整 spec（与 copyFromId 二选一）。 */
    spec: LabelTemplateSpec.optional(),
    /** 复制来源模板 id（系统/家庭同 kind 模板）。 */
    copyFromId: Id.optional(),
  })
  .refine((value) => value.spec !== undefined || value.copyFromId !== undefined, {
    message: 'spec 与 copyFromId 至少提供一个',
    path: ['spec'],
  });
/** {@link CreateLabelTemplateRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateLabelTemplateRequest = z.infer<typeof CreateLabelTemplateRequest>;

/** 修改模板请求：原地编辑（无版本），`kind` 不可改。 */
export const PatchLabelTemplateRequest = z
  .strictObject({
    /** 新名称（可选）。 */
    name: z.string().trim().min(1).max(60).optional(),
    /** 新 spec（可选，整体替换）。 */
    spec: LabelTemplateSpec.optional(),
  })
  .refine((value) => value.name !== undefined || value.spec !== undefined, {
    message: 'name 与 spec 至少提供一个',
  });
/** {@link PatchLabelTemplateRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchLabelTemplateRequest = z.infer<typeof PatchLabelTemplateRequest>;

/** 模板 id 路径参数。 */
export const LabelTemplateIdParams = z.object({
  /** 模板 id。 */
  id: Id,
});
/** {@link LabelTemplateIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelTemplateIdParams = z.infer<typeof LabelTemplateIdParams>;

/** 码 id 路径参数。 */
export const LabelCodeIdParams = z.object({
  /** 码 id（UUID）。 */
  id: Id,
});
/** {@link LabelCodeIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelCodeIdParams = z.infer<typeof LabelCodeIdParams>;

/** 标签字段快照：渲染、预览与“内容有更新”判定共用的唯一派生结构。 */
export const LabelFieldsSnapshot = z.object({
  /** 名称（已按显示宽度截断）。 */
  name: z.string(),
  /** 位置槽位文本（房间·柜体·格位/收纳盒；片段以无空格 `·` 连接，按模板截断且最多 2 行；可空）。 */
  location: z.string().nullable(),
  /** meta 文本（container=颜色名；item=家庭名；关闭时为 null）。 */
  meta: z.string().nullable(),
  /** footer 静态文本（关闭/空时为 null）。 */
  footer: z.string().nullable(),
  /** 17 字符短码（底部通栏，必须完整）。 */
  shortCode: z.string(),
  /** 各槽位实际显示宽度（显示列数），供容量与警告判定。 */
  displayWidths: z.object({
    /** 名称显示列数。 */
    name: z.number().int().nonnegative(),
    /** 位置显示列数。 */
    location: z.number().int().nonnegative(),
    /** meta 显示列数。 */
    meta: z.number().int().nonnegative(),
    /** footer 显示列数。 */
    footer: z.number().int().nonnegative(),
  }),
});
/** {@link LabelFieldsSnapshot} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelFieldsSnapshot = z.infer<typeof LabelFieldsSnapshot>;

/** 标签警告码（不阻断）：截断 / 隐藏 / 字号过小 / 家庭名可见。 */
export const LabelWarning = z.object({
  /** 警告码。 */
  code: z.enum([
    'LABEL_TEXT_TRUNCATED',
    'LABEL_TEXT_HIDDEN',
    'LABEL_FONT_TOO_SMALL',
    'LABEL_FAMILY_NAME_VISIBLE',
  ]),
  /** 中文提示；用户可见。 */
  message: z.string(),
  /** 关联槽位（`name`/`location`/`meta`/`footer`/`shortCode`，可空）。 */
  field: z.string().optional(),
});
/** {@link LabelWarning} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelWarning = z.infer<typeof LabelWarning>;

/** 预览请求：编辑器/标签 Sheet/批量缩略图统一入口；`spec` 优先于 `templateId`。 */
export const LabelPreviewRequest = z.strictObject({
  /** 临时 spec（优先）。 */
  spec: LabelTemplateSpec.optional(),
  /** 模板 id（spec 缺省时使用）。 */
  templateId: Id.optional(),
  /** 无模板时的 kind（决定示例字段）。 */
  kind: LabelTemplateKind.optional(),
  /** 真实码 id；缺省使用 golden 示例码与示例字段。 */
  sampleCodeId: Id.optional(),
  /**
   * 位置打印模式（缺省 `auto`）。带真实 `sampleCodeId` 时按此模式解析实体位置；
   * 无真实样本实体（模板编辑器示例预览）时沿用旧示例字段，不受此值影响。
   */
  locationPrint: LabelLocationPrint.optional(),
});
/** {@link LabelPreviewRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPreviewRequest = z.infer<typeof LabelPreviewRequest>;

/** 预览响应：`previewKey` 是缓存键（不含 media）。 */
export const LabelPreviewResponse = z.object({
  /** data URL（`data:image/png;base64,...`，服务端以 png_2x 渲染），仅用于显示，不进分享路径。 */
  previewDataUrl: z.string(),
  /** 不阻断警告。 */
  warnings: z.array(LabelWarning),
  /** 画布宽（dots）。 */
  widthDots: z.number().int().positive(),
  /** 画布高（dots）。 */
  heightDots: z.number().int().positive(),
  /** QR 盒边长（dots，随模板尺寸：40×30 为 123、60×40 为 205）。 */
  qrBoxDots: z.number().int().positive(),
  /** 缓存键：hash(specCanonical, fieldsCanonical, rendererVersion, fontSha)，不含 media。 */
  previewKey: z.string(),
});
/** {@link LabelPreviewResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPreviewResponse = z.infer<typeof LabelPreviewResponse>;

/** 单件渲染查询：模板与缩放（PNG）。 */
export const LabelPngRenderQuery = z.strictObject({
  /** 模板 id（缺省走默认解析链）。 */
  templateId: Id.optional(),
  /** 缩放：1=原生，2=原生重绘（照片打印），默认 2。 */
  scale: z
    .union([z.literal('1'), z.literal('2')])
    .default('2')
    .transform((value) => Number(value)),
  /** 位置打印模式（缺省 `auto`）。 */
  locationPrint: LabelLocationPrint.optional(),
});
/** {@link LabelPngRenderQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPngRenderQuery = z.infer<typeof LabelPngRenderQuery>;

/** 单件渲染查询：模板（PDF）。 */
export const LabelPdfRenderQuery = z.strictObject({
  /** 模板 id（缺省走默认解析链）。 */
  templateId: Id.optional(),
  /** 位置打印模式（缺省 `auto`）。 */
  locationPrint: LabelLocationPrint.optional(),
});
/** {@link LabelPdfRenderQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPdfRenderQuery = z.infer<typeof LabelPdfRenderQuery>;

/** 批量预检状态：`skipped` 优先于 `needsAdjust`，`needsAdjust` 优先于 `printable`。 */
export const BatchPreflightStatus = z.enum(['printable', 'needsAdjust', 'skipped']);
/** {@link BatchPreflightStatus} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BatchPreflightStatus = z.infer<typeof BatchPreflightStatus>;

/** 批量预检跳过原因：码已退役 / 实体软删。 */
export const BatchSkipReason = z.enum(['code_retired', 'entity_deleted']);
/** {@link BatchSkipReason} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BatchSkipReason = z.infer<typeof BatchSkipReason>;

/** 批量预检阻断错误（可聚合多条；与错误码注册表一致）。 */
export const LabelBlockingError = z.object({
  /** 阻断错误码（聚合展示，不静默取首条）。 */
  code: z.enum([
    'LABEL_FIELD_MISSING',
    'LABEL_FONT_MISSING_GLYPH',
    'LABEL_TEMPLATE_INVALID',
    'LABEL_SIZE_UNSUPPORTED',
    'CODE_TYPE_MISMATCH',
    'CODE_RETIRED',
    'LABEL_RENDER_FAILED',
  ]),
  /** 中文说明；UI 就地标红。 */
  message: z.string(),
  /** 关联槽位/字段（`codeIds[i]` 或 `name`/`location` 等，可空）。 */
  field: z.string().optional(),
});
/** {@link LabelBlockingError} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelBlockingError = z.infer<typeof LabelBlockingError>;

/** 批量预检逐项结果。 */
export const BatchPreflightItem = z.object({
  /** 码 id。 */
  codeId: Id,
  /** 状态（映射与优先级见 `docs/design/pages/label-batch.md`）。 */
  status: BatchPreflightStatus,
  /** 跳过原因（仅 `skipped`）。 */
  reason: BatchSkipReason.optional(),
  /** 阻断错误（`needsAdjust` 时至少一条；渲染/校验错误码）。 */
  errors: z.array(LabelBlockingError).default([]),
  /** 不阻断警告。 */
  warnings: z.array(LabelWarning).default([]),
});
/** {@link BatchPreflightItem} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BatchPreflightItem = z.infer<typeof BatchPreflightItem>;

/** 批量预检响应：`counts` 三项之和 = 去重后 codeIds 长度。 */
export const BatchPreflightResponse = z.object({
  /** 分类计数。 */
  counts: z.object({
    /** 可打印（同时含 needsAdjust 之外的全部可渲染项）。 */
    printable: z.number().int().nonnegative(),
    /** 需调整后才能打印。 */
    needsAdjust: z.number().int().nonnegative(),
    /** 本批跳过。 */
    skipped: z.number().int().nonnegative(),
  }),
  /** 逐项结果（按请求顺序，去重后）。 */
  items: z.array(BatchPreflightItem),
});
/** {@link BatchPreflightResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BatchPreflightResponse = z.infer<typeof BatchPreflightResponse>;

/** 批量渲染/预检请求：`dryRun=true` 返回 JSON 预检；否则返回多页 PDF。 */
export const BatchRenderRequest = z.strictObject({
  /** 码 id 列表（去重后 1..100；空白/重复由服务端规范化后计数）。 */
  codeIds: z.array(Id).min(1).max(100),
  /** 模板 id（缺省走默认解析链）。 */
  templateId: Id.optional(),
  /** 预检模式：只读、不产出 PDF、不写记录。 */
  dryRun: z.boolean().default(false),
  /** 位置打印模式（缺省 `auto`）；预检与生成为同一模式。 */
  locationPrint: LabelLocationPrint.optional(),
});
/** {@link BatchRenderRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BatchRenderRequest = z.infer<typeof BatchRenderRequest>;

/** 记录视图：动作/变体/快照 + 重打门禁；快照为写入时冻结副本。 */
export const LabelPrintView = z.object({
  /** 记录 id。 */
  id: Id,
  /** 码串（17 字符）。 */
  code: z.string(),
  /** 码 id。 */
  codeId: Id,
  /** 动作。 */
  action: LabelPrintAction,
  /** 实体类型。 */
  entityType: LabelEntityType,
  /** 实体 id（实体硬删后仍保留历史）。 */
  entityId: Id,
  /** 实体名称快照。 */
  entityNameSnapshot: z.string(),
  /** 模板 id（模板删除后为 null，快照保留）。 */
  templateId: Id.nullable(),
  /** 模板名称快照。 */
  templateNameSnapshot: z.string(),
  /** 模板 spec 冻结副本（含 media 快照）。 */
  templateSnapshot: LabelTemplateSpec,
  /** 字段快照（服务端唯一生成）。 */
  fieldsSnapshot: LabelFieldsSnapshot,
  /** 输出变体。 */
  variant: LabelVariant,
  /** 输出宽（dots）。 */
  widthDots: z.number().int().positive(),
  /** 输出高（dots）。 */
  heightDots: z.number().int().positive(),
  /** 渲染键（sha256 hex）。 */
  renderKey: z.string(),
  /** 渲染器版本（如 `label-renderer/7`）。 */
  rendererVersion: z.string(),
  /** 创建时间。 */
  createdAt: Timestamp,
  /** 操作者名称（可空，触发器/系统写入为 null）。 */
  actorName: z.string().nullable(),
  /** 是否可重打：码 retired 或实体硬删时禁用。 */
  canReprint: z.boolean(),
  /**
   * 禁用原因：`retired` 码已停用；`entity_deleted` 实体在回收站（可恢复后重打）；
   * `entity_missing` 实体已硬删（历史记录只读）。
   */
  disabledReason: z.enum(['retired', 'entity_deleted', 'entity_missing']).nullable(),
});
/** {@link LabelPrintView} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPrintView = z.infer<typeof LabelPrintView>;

/** 记录列表查询：码/实体/动作/时间范围 + 游标。 */
export const LabelPrintListQuery = z.strictObject({
  /** 码 id 过滤。 */
  codeId: Id.optional(),
  /** 实体类型过滤。 */
  entityType: LabelEntityType.optional(),
  /** 实体 id 过滤（必须与 entityType 同传才会生效）。 */
  entityId: Id.optional(),
  /** 动作过滤：默认 exported+shared（stuck 不单独成行）。 */
  action: z.enum(['exported', 'shared']).optional(),
  /** 时间范围：家庭时区自然日；默认 all。 */
  range: z.enum(['today', '7d', 'all']).default('all'),
  /** 游标（不透明）。 */
  cursor: z.string().max(512).optional(),
  /** 每页条数（1–100，默认 20）。 */
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
/** {@link LabelPrintListQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPrintListQuery = z.infer<typeof LabelPrintListQuery>;

/** 待记录的单件/照片批量条目：逐码 renderKey 来自对应渲染响应头。 */
export const LabelPrintItem = z.strictObject({
  /** 码 id。 */
  codeId: Id,
  /** 渲染键（64 hex）；`stuck` 时不传。 */
  renderKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
});
/** {@link LabelPrintItem} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPrintItem = z.infer<typeof LabelPrintItem>;

/**
 * 写打印记录请求（唯一写入口；三类动作与载荷矩阵）。
 *
 * @remarks `exported`/`shared` 可逐码 `items[{codeId,renderKey}]` 或批量 `codeIds[]+renderKey`；
 * `stuck` 只接受 `items:[{codeId}]`，服务端克隆最近导出/分享记录。动作→变体矩阵：`exported`
 * 逐码接受 `png_1x`/`png_2x`/`label_pdf`、批量接受 `batch_pdf`；`shared` 逐码接受
 * `png_2x`/`label_pdf`、批量接受 `batch_pdf`；`stuck` 禁止变体。混用/变体不匹配 422
 * `VALIDATION_FAILED`。
 */
export const CreateLabelPrintRequest = z
  .strictObject({
    /** 动作：exported / shared / stuck。 */
    action: LabelPrintAction,
    /** 输出变体：exported/shared 必填且受动作矩阵约束；stuck 禁止。 */
    variant: z.enum(['png_1x', 'png_2x', 'label_pdf', 'batch_pdf']).optional(),
    /** 模板 id（服务端按当前 spec 重算 renderKey 校验）。 */
    templateId: Id.optional(),
    /** 逐码条目（1..100）。 */
    items: z.array(LabelPrintItem).min(1).max(100).optional(),
    /** 批量码 id 列表（与服务端 batch renderKey 配对）。 */
    codeIds: z.array(Id).min(1).max(100).optional(),
    /** 批量 renderKey（64 hex；仅 `codeIds` 模式）。 */
    renderKey: z
      .string()
      .regex(/^[0-9a-f]{64}$/u)
      .optional(),
    /**
     * 位置打印模式（缺省 `auto`）；写记录时按同一模式重算 renderKey 校验。
     * `stuck` 不使用（克隆最近导出/分享记录）。
     */
    locationPrint: LabelLocationPrint.optional(),
  })
  .refine((value) => (value.items === undefined) !== (value.codeIds === undefined), {
    message: 'items 与 codeIds 必须且只能提供一个',
    path: ['items'],
  })
  .refine((value) => (value.action === 'stuck' ? value.variant === undefined && value.renderKey === undefined : true), {
    message: 'stuck 不接受 variant/renderKey（服务端克隆最近导出记录）',
    path: ['variant'],
  })
  .refine((value) => (value.action === 'stuck' ? value.items !== undefined : true), {
    message: 'stuck 只接受 items:[{codeId}]',
    path: ['items'],
  });
/** {@link CreateLabelPrintRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateLabelPrintRequest = z.infer<typeof CreateLabelPrintRequest>;

/** 写记录响应：逐码记录行（每码一行）；stuck 幂等命中返回 200 现有记录。 */
export const CreateLabelPrintResponse = z.object({
  /** 本次写入（或幂等命中）的记录列表。 */
  items: z.array(LabelPrintView),
});
/** {@link CreateLabelPrintResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateLabelPrintResponse = z.infer<typeof CreateLabelPrintResponse>;

/** 渲染路径参数：码 id（`/label-renders/{codeId}/...`）。 */
export const RenderCodeIdParams = z.object({
  /** 码 id。 */
  codeId: Id,
});
/** {@link RenderCodeIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RenderCodeIdParams = z.infer<typeof RenderCodeIdParams>;

/** 打印记录分页响应（返回 `total` 供筛选 chip 计数）。 */
export const LabelPrintListResponse = z.object({
  /** 记录列表（倒序）。 */
  items: z.array(LabelPrintView),
  /** 下一页游标。 */
  nextCursor: z.string().nullable(),
  /** 是否还有下一页。 */
  hasMore: z.boolean(),
  /** 当前筛选下总条数（展示用，不参与翻页）。 */
  total: z.number().int().nonnegative(),
});
/** {@link LabelPrintListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPrintListResponse = z.infer<typeof LabelPrintListResponse>;
