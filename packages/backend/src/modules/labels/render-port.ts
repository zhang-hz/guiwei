/**
 * 标签渲染端口（labels 模块对外定义、渲染实现注入）。
 *
 * 职责：冻结「标签数据 → PNG/PDF 字节」的服务端接口与元数据结构。渲染实现（canvas + QR + PDF、
 * GB2312 子集字体（含位置分隔符）、多预设布局、2× 原生重绘、LRU 缓存）由渲染侧实现并注入；
 * labels 模块只负责解析模板、生成字段快照、计算 renderKey、写记录与拼装响应头。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码）。
 *
 * 边界：本波只定义类型与端口，不实现像素绘制、字体子集、PDF 封装与缓存；
 * 渲染实现不得写数据库/记录（渲染与预览是纯读），不得自行改写字段快照。
 *
 * 关键不变量：
 * - 同一输入（spec + fields + payload + variant + 尺寸 + rendererVersion + fontSha256）必须产出同字节；
 * - `version`/`fontSha256` 是 renderKey 的组成部分，实现变更必须同时变更它们，历史记录靠快照解释；
 * - 渲染失败抛 `LabelRenderError`（映射 500 `LABEL_RENDER_FAILED`），禁止返回占位图；
 * - 缺字抛 `code='LABEL_FONT_MISSING_GLYPH'` 的 422 错误，detail 列字符（≤3 个），不渲染 tofu。
 */
import type { LabelFieldsSnapshot, LabelTemplateSpec, LabelVariant } from '@guiwei/shared';

import type { LabelFieldIssue } from './errors.js';

/** 渲染输入：模板 spec（含 media 但实现不得让 media 影响字节）+ 字段快照 + 码载荷。 */
export interface LabelRenderInput {
  /** 模板 spec（规范化后，整数 dots；`media` 不参与像素与 renderKey）。 */
  readonly spec: LabelTemplateSpec;
  /** 字段快照（服务端唯一生成，含短码与显示宽度）。 */
  readonly fields: LabelFieldsSnapshot;
  /** 二维码载荷（`https://{origin}/s/{CODE}`，`url-v1` 唯一 profile）。 */
  readonly payload: string;
  /** 输出变体：png_1x / png_2x / label_pdf / batch_pdf（单件渲染只用 png_1x/png_2x/label_pdf）。 */
  readonly variant: LabelVariant;
}

/** 渲染结果：字节 + 响应头所需元数据。 */
export interface LabelRenderResult {
  /** 输出字节（PNG 或 PDF）。 */
  readonly bytes: Buffer;
  /** 实际 MIME（`image/png` / `application/pdf`）。 */
  readonly contentType: 'image/png' | 'application/pdf';
  /** 输出宽（dots；PNG 为像素宽、PDF 为页面 dots 宽）。 */
  readonly widthDots: number;
  /** 输出高（dots）。 */
  readonly heightDots: number;
  /** 不阻断警告（截断/隐藏/字号/家庭名可见；由布局实现判定）。 */
  readonly warnings: readonly LabelRenderWarning[];
}

/** 不阻断警告（与共享 `LabelWarning` 同形，但字段可选以兼容内部判定）。 */
export interface LabelRenderWarning {
  /** 警告码。 */
  readonly code: 'LABEL_TEXT_TRUNCATED' | 'LABEL_TEXT_HIDDEN' | 'LABEL_FONT_TOO_SMALL' | 'LABEL_FAMILY_NAME_VISIBLE';
  /** 关联槽位。 */
  readonly field?: string;
  /** 中文提示（用户可见）。 */
  readonly message: string;
}

/** 渲染失败分类：`render`=500 LABEL_RENDER_FAILED；`glyph`=422 LABEL_FONT_MISSING_GLYPH。 */
export type LabelRenderFailureKind = 'render' | 'glyph';

/** 渲染错误：由渲染实现抛出，labels 模块映射为标签域错误。 */
export class LabelRenderError extends Error {
  /** 失败分类。 */
  readonly kind: LabelRenderFailureKind;

  /** 缺字字符（仅 `kind='glyph'`；≤3 个字符，用户可见）。 */
  readonly characters: string | undefined;

  /**
   * @param kind 失败分类。
   * @param message 可读说明（不含堆栈/密钥）。
   * @param characters 缺字字符（glyph 时提供）。
   */
  constructor(kind: LabelRenderFailureKind, message: string, characters?: string) {
    super(message);
    this.name = 'LabelRenderError';
    this.kind = kind;
    this.characters = characters;
  }
}

/**
 * 标签渲染端口：由渲染实现（S4）注入 API 组合根。
 *
 * @remarks 实现必须线程内可重入（API 并发渲染），内部缓存按 renderKey 单飞/容量受限；
 * 不得依赖请求上下文（位置无关），不得写 DB。
 */
export interface LabelRendererPort {
  /** 渲染器版本（如 `label-renderer/5`）；参与 renderKey，行为变化必须升版。 */
  readonly version: string;

  /** 字体资产 SHA-256（十六进制）；参与 renderKey，字体资产变化必须同步。 */
  readonly fontSha256: string;

  /**
   * 渲染单件标签。
   *
   * @param input spec/fields/payload/variant。
   * @returns 字节与元数据（含 warnings）；失败抛 {@link LabelRenderError}。
   */
  render(input: LabelRenderInput): Promise<LabelRenderResult>;

  /**
   * 逐页渲染并封装为多页 PDF。
   *
   * @param inputs 按请求顺序的渲染输入（1..100，页面=模板物理尺寸）。
   * @returns 多页 PDF 字节；任一项失败抛 {@link LabelRenderError}。
   */
  renderBatchPdf(inputs: readonly LabelRenderInput[]): Promise<LabelRenderResult>;
}

/**
 * 字段校验端口：渲染实现可提供字体覆盖预检（无渲染时由布局实现注入）。
 *
 * 预检按标签 CJK 静态子集判定；短码 ASCII 也由该子集覆盖，不回退 mono 或系统字体。
 */
export interface LabelGlyphCheckerPort {
  /**
   * 检查文本是否全部被标签 CJK 静态子集覆盖。
   *
   * @param text 待检查文本。
   * @returns 缺失字符列表（空数组=全覆盖）；不回退 mono 或系统字体。
   */
  missingGlyphs(text: string): readonly string[];
}

/** 校验阻断项（渲染前字体验证聚合用）。 */
export type LabelRenderIssue = LabelFieldIssue;
