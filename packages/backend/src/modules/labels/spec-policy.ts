/**
 * 模板 spec 的服务端业务校验与规范化（共享 Zod 之外的第二层）。
 *
 * 职责：校验共享 Zod 无法表达的业务规则：kind 一致性、minimal 槽位白名单、尺寸/layout 下限、
 * 介质预设与尺寸对应关系、介质打印宽高与「标称 mm × 校准修正」一致、footer 显示列上限；
 * 并产出 `LABEL_TEMPLATE_INVALID` / `LABEL_SIZE_UNSUPPORTED` 的聚合阻断项。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9、§7.19（模板 spec 语义）；
 * `docs/design/pages/label-template-editor.md`（字段/尺寸/介质与校准约束）。
 *
 * 边界：不校验字体覆盖（渲染实现预检）、不计算垂直自然高（布局实现）；不做像素渲染。
 * 共享 schema 已保证类型/枚举/整数/范围，本文件只拒绝「结构合法但业务不可用」的 spec。
 *
 * 关键不变量：
 * - 任何写入库的 spec 必须先通过本校验；系统模板种子与运行时校验同口径；
 * - 阻断项全量聚合（不短路），错误顺序稳定：kind → minimal 槽位 → 尺寸 → 介质 → footer；
 * - 单位 dots；mm 派生仅用于介质打印指引，不反向参与渲染。
 */
import type { LabelMediaProfile, LabelTemplateKind, LabelTemplateSpec } from '@guiwei/shared';
import {
  LABEL_MAX_WIDTH_DOTS,
  LABEL_SIZE_LIMITS,
  LABEL_SIZE_PRESETS,
  MEDIA_PRESETS,
  calibratedMmFromDots,
  nominalMmFromDots,
} from '@guiwei/shared';

import { displayWidth } from './fields.js';
import type { LabelFieldIssue } from './errors.js';

/** 标准版式最小宽（dots）：右列需容纳 QR 外的文本列。 */
const STANDARD_MIN_WIDTH_DOTS = 300;

/** 标准版式最小高（dots）。 */
const STANDARD_MIN_HEIGHT_DOTS = 240;

/** minimal 版式最小宽（dots）。 */
const MINIMAL_MIN_WIDTH_DOTS = 212;

/** minimal 单行最小高（dots）：名称区顶 155 + 默认 7pt 行高 24 + 内容下界 37。 */
const MINIMAL_MIN_HEIGHT_ONE_LINE = 216;

/** minimal 两行名称最小高（dots）：名称区顶 155 + 两行 48 + 内容下界 37。 */
const MINIMAL_MIN_HEIGHT_TWO_LINES = 240;

/** minimal 三行名称最小高（dots）：名称区顶 155 + 三行 72 + 内容下界 37。 */
const MINIMAL_MIN_HEIGHT_THREE_LINES = 264;

/** minimal 四行名称最小高（dots）：名称区顶 155 + 四行 96 + 内容下界 37。 */
const MINIMAL_MIN_HEIGHT_FOUR_LINES = 288;

/** minimal 最小高度按名称上限行数查表（默认 7pt 行高；实际字号仍由布局校验）。 */
const MINIMAL_MIN_HEIGHTS = Object.freeze({
  1: MINIMAL_MIN_HEIGHT_ONE_LINE,
  2: MINIMAL_MIN_HEIGHT_TWO_LINES,
  3: MINIMAL_MIN_HEIGHT_THREE_LINES,
  4: MINIMAL_MIN_HEIGHT_FOUR_LINES,
} as const);

/** footer 静态文本最大显示列。 */
const FOOTER_MAX_COLUMNS = 24;

/** 介质打印宽高与「标称 × 校准修正」派生值的允许误差（mm；1 位小数舍入的容差）。 */
const MEDIA_PRINT_MM_TOLERANCE = 0.05;

/** 介质预设宽高（mm）→ dots（203dpi = 8 dots/mm）。 */
function presetDots(presetId: string): { widthDots: number; heightDots: number } | null {
  const preset = MEDIA_PRESETS.find((item) => item.presetId === presetId);
  if (preset === undefined) return null;
  return { widthDots: Math.round(preset.widthMm * 8), heightDots: Math.round(preset.heightMm * 8) };
}

/**
 * 按尺寸生成默认介质档案。
 *
 * @param widthDots 画布宽（dots）。
 * @param heightDots 画布高（dots）。
 * @returns 与尺寸对应的介质预设档案；非预设尺寸返回 `custom`。
 */
export function defaultMediaProfile(widthDots: number, heightDots: number): LabelMediaProfile {
  const preset = MEDIA_PRESETS.find(
    (item) => Math.round(item.widthMm * 8) === widthDots && Math.round(item.heightMm * 8) === heightDots,
  );
  const widthMm = nominalMmFromDots(widthDots);
  const heightMm = nominalMmFromDots(heightDots);
  return {
    presetId: preset?.presetId ?? 'custom',
    paper: preset?.paper ?? 'gap',
    material: 'thermal',
    print: {
      widthMm,
      heightMm,
      widthCorrectionPermille: 0,
      heightCorrectionPermille: 0,
    },
    offsetDots: { x: 0, y: 0 },
    calibratedAt: null,
    note: '',
  };
}

/** 尺寸预设 dots（来自共享常量）；用于判断 spec 尺寸是否命中预设。 */
function sizePresetName(widthDots: number, heightDots: number): string | null {
  const preset = LABEL_SIZE_PRESETS.find(
    (item) => item.widthDots === widthDots && item.heightDots === heightDots,
  );
  return preset?.presetId ?? null;
}

/**
 * 校验模板 spec 的业务规则。
 *
 * @param spec 已通过共享 Zod 的 spec。
 * @param expectedKind 期望 kind（模板自身的 kind / 码对应实体类型）；不一致报 `LABEL_TEMPLATE_INVALID`。
 * @returns 阻断项列表；空数组表示通过。
 */
export function specIssues(spec: LabelTemplateSpec, expectedKind?: LabelTemplateKind): LabelFieldIssue[] {
  const issues: LabelFieldIssue[] = [];
  if (expectedKind !== undefined && spec.kind !== expectedKind) {
    issues.push({
      code: 'LABEL_TEMPLATE_INVALID',
      field: 'spec.kind',
      message: '模板类型与标签类型不一致',
    });
  }

  // minimal 槽位白名单：仅名称 + 短码 + QR，其余槽位必须关闭（禁止静默丢弃）。
  if (spec.layout === 'minimal') {
    if (spec.fields.location.enabled) {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'spec.fields.location', message: '极简版式不显示位置' });
    }
    if (spec.fields.meta.enabled) {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'spec.fields.meta', message: '极简版式不显示附加信息' });
    }
    if (spec.fields.footer.enabled) {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'spec.fields.footer', message: '极简版式不显示页脚' });
    }
    if (spec.fields.separator) {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'spec.fields.separator', message: '极简版式不使用分隔线' });
    }
  }

  // 尺寸/layout 下限（共享 schema 保证 212–384 / 240–800 的硬边界）。
  const { widthDots, heightDots } = spec.size;
  if (widthDots > LABEL_MAX_WIDTH_DOTS) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'spec.size.widthDots', message: '标签宽度超过打印头最大宽度' });
  }
  if (widthDots < LABEL_SIZE_LIMITS.widthDots.min || widthDots > LABEL_SIZE_LIMITS.widthDots.max) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'spec.size.widthDots', message: '标签宽度超出支持范围' });
  }
  if (heightDots < LABEL_SIZE_LIMITS.heightDots.min || heightDots > LABEL_SIZE_LIMITS.heightDots.max) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'spec.size.heightDots', message: '标签高度超出支持范围' });
  }
  if (spec.layout === 'standard') {
    if (widthDots < STANDARD_MIN_WIDTH_DOTS) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'spec.size.widthDots', message: '标准版式至少需要 37.5 毫米宽' });
    }
    if (heightDots < STANDARD_MIN_HEIGHT_DOTS) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'spec.size.heightDots', message: '标准版式至少需要 30 毫米高' });
    }
  } else {
    if (widthDots < MINIMAL_MIN_WIDTH_DOTS) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'spec.size.widthDots', message: '极简版式至少需要 26.5 毫米宽' });
    }
    const minimumHeight =
      MINIMAL_MIN_HEIGHTS[spec.fields.name.maxLines as 1 | 2 | 3 | 4] ?? MINIMAL_MIN_HEIGHT_ONE_LINE;
    if (heightDots < minimumHeight) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'spec.size.heightDots', message: '极简版式高度不足' });
    }
  }

  // footer 静态文本显示列上限（超长必须用户改短，不静默截断）。
  if (spec.fields.footer.enabled && displayWidth(spec.fields.footer.text) > FOOTER_MAX_COLUMNS) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'spec.fields.footer.text', message: '页脚最多 24 个显示字符' });
  }

  // 介质档案：预设与尺寸必须对应；打印宽高必须等于「标称 mm × 校准修正」派生值（±0.05）；
  // 修正必须在 ±10%（±100‰）。
  const media = spec.media;
  if (media.presetId !== 'custom') {
    const expected = presetDots(media.presetId);
    if (expected === null) {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'spec.media.presetId', message: '未知介质预设' });
    } else if (expected.widthDots !== widthDots || expected.heightDots !== heightDots) {
      issues.push({
        code: 'LABEL_SIZE_UNSUPPORTED',
        field: 'spec.media.presetId',
        message: '介质预设与标签尺寸不一致',
      });
    }
  }
  if (Math.abs(media.print.widthCorrectionPermille) > 100 || Math.abs(media.print.heightCorrectionPermille) > 100) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'spec.media.print', message: '校准修正超出范围（±100‰）' });
  }
  // 校准后指引值 = 标称 mm × (1 + permille/1000)，1 位小数；print.widthMm/heightMm 必须等于
  // 该派生值（±0.05 容差）。打印宽高不再是标称值本身，因此 ±10% 内的校准值可以保存。
  const expectedWidthMm = calibratedMmFromDots(widthDots, media.print.widthCorrectionPermille);
  const expectedHeightMm = calibratedMmFromDots(heightDots, media.print.heightCorrectionPermille);
  if (Math.abs(media.print.widthMm - expectedWidthMm) > MEDIA_PRINT_MM_TOLERANCE) {
    issues.push({
      code: 'LABEL_TEMPLATE_INVALID',
      field: 'spec.media.print.widthMm',
      message: `打印宽度应为校准后宽度 ${expectedWidthMm} 毫米（标称 ${nominalMmFromDots(widthDots)} 毫米 × ${media.print.widthCorrectionPermille}‰）`,
    });
  }
  if (Math.abs(media.print.heightMm - expectedHeightMm) > MEDIA_PRINT_MM_TOLERANCE) {
    issues.push({
      code: 'LABEL_TEMPLATE_INVALID',
      field: 'spec.media.print.heightMm',
      message: `打印高度应为校准后高度 ${expectedHeightMm} 毫米（标称 ${nominalMmFromDots(heightDots)} 毫米 × ${media.print.heightCorrectionPermille}‰）`,
    });
  }

  return issues;
}

/**
 * 校验临时 spec（创建/编辑/预览）并返回阻断项。
 *
 * @param spec 待校验 spec。
 * @param expectedKind 期望 kind（模板编辑时为原 kind，创建时为请求 kind）。
 * @returns 阻断项；空数组通过。
 */
export function templateSpecIssues(spec: LabelTemplateSpec, expectedKind?: LabelTemplateKind): LabelFieldIssue[] {
  return specIssues(spec, expectedKind);
}

/**
 * 校验真实码渲染前的字段与类型一致性。
 *
 * @param spec 生效模板 spec。
 * @param codeType 码类型（1=物品、2=收纳盒）。
 * @param entityName 实体名称（渲染字段来源）。
 * @returns 阻断项；`CODE_TYPE_MISMATCH` 表示模板 kind 与码类型不符，`LABEL_FIELD_MISSING` 表示名称为空。
 */
export function renderPrecheckIssues(
  spec: LabelTemplateSpec,
  codeType: 1 | 2,
  entityName: string,
): LabelFieldIssue[] {
  const issues: LabelFieldIssue[] = [];
  const expectedKind: LabelTemplateKind = codeType === 1 ? 'item' : 'container';
  if (spec.kind !== expectedKind) {
    issues.push({ code: 'CODE_TYPE_MISMATCH', field: 'templateId', message: '模板类型与标签码类型不一致' });
  }
  issues.push(...specIssues(spec));
  if (entityName.trim().length === 0) {
    issues.push({ code: 'LABEL_FIELD_MISSING', field: 'name', message: '标签名称为空' });
  }
  return issues;
}

/**
 * 判断尺寸是否命中共享预设（供 UI/测试展示；不阻断自定义尺寸）。
 *
 * @param widthDots 宽（dots）。
 * @param heightDots 高（dots）。
 * @returns 预设 id；自定义尺寸返回 null。
 */
export function matchedSizePreset(widthDots: number, heightDots: number): string | null {
  return sizePresetName(widthDots, heightDots);
}
