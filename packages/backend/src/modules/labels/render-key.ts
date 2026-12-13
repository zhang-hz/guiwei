/**
 * 标签 renderKey / previewKey / 批量键派生（纯函数，无 I/O）。
 *
 * 职责：定义唯一键算法，供渲染响应头（`X-Label-Render-Key`）、打印记录写入口的服务端重算校验、
 * 预览缓存键与批量 PDF 键共用；同一算法在浏览器侧只消费、不复刻。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §7.3（批量键公式）、
 * §8.5（响应头）、§8.6（renderKey 输入：fontSha/spec 归一化 JSON（不含 media）/fields/payload/variant/尺寸）、
 * §8.8（previewKey 不含 media）。
 *
 * 边界：只做归一化 JSON 与 SHA-256；不读数据库、不读文件、不判断内容是否过期（比较由服务层做）。
 *
 * 关键不变量：
 * - 归一化 JSON 递归按键名排序，保证同内容不同对象键序得到同字节；
 * - `spec.media`（介质档案/校准）从 renderKey 与 previewKey 输入中剔除：校准不改变渲染字节；
 * - 键长度恒 64 位小写十六进制；算法前缀（`label-render/1` 等）变化即键域变化。
 */
import { createHash } from 'node:crypto';

import type { LabelFieldsSnapshot, LabelTemplateSpec, LabelVariant } from '@guiwei/shared';

/** 单件渲染键域前缀。 */
const RENDER_KEY_PREFIX = 'label-render/1';

/** 批量渲染键域前缀（公式冻结：`label-batch/1|rendererVersion|fontSha|templateId|size|...`）。 */
const BATCH_KEY_PREFIX = 'label-batch/1';

/** 预览键域前缀。 */
const PREVIEW_KEY_PREFIX = 'label-preview/1';

/** 将任意 JSON 值归一化为稳定字符串（对象键递归排序）。 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

/** 递归排序对象键；数组保持顺序。 */
function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = sortValue(source[key]);
    }
    return sorted;
  }
  return value;
}

/** 计算 SHA-256 十六进制摘要。 */
function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * renderKey 的 spec 归一化：剔除介质档案 `media` 与仅记录用途字段。
 *
 * @param spec 模板 spec。
 * @returns 不含 `media` 的归一化 JSON 字符串。
 */
export function canonicalSpecForRenderKey(spec: LabelTemplateSpec): string {
  const { media: _media, ...rest } = spec;
  return canonicalJson(rest);
}

/**
 * 字段快照归一化（含显示宽度；作为渲染输入的一部分参与键）。
 *
 * @param fields 字段快照。
 * @returns 归一化 JSON 字符串。
 */
export function canonicalFields(fields: LabelFieldsSnapshot): string {
  return canonicalJson(fields);
}

/** 单件 renderKey 输入。 */
export interface LabelRenderKeyInput {
  /** 规范化模板 spec（`media` 不参与）。 */
  readonly spec: LabelTemplateSpec;
  /** 字段快照。 */
  readonly fields: LabelFieldsSnapshot;
  /** 二维码载荷（`https://{origin}/s/{CODE}`）。 */
  readonly payload: string;
  /** 输出变体。 */
  readonly variant: LabelVariant;
  /** 渲染器版本。 */
  readonly rendererVersion: string;
  /** 字体资产 SHA-256。 */
  readonly fontSha256: string;
}

/**
 * 计算单件 renderKey（64 位小写十六进制）。
 *
 * @param input spec/fields/payload/variant/rendererVersion/fontSha256。
 * @returns renderKey；同一输入恒等。
 * @remarks `widthDots/heightDots` 已包含在 `spec.size` 中，无需重复传参。
 */
export function computeRenderKey(input: LabelRenderKeyInput): string {
  return sha256(
    [
      RENDER_KEY_PREFIX,
      input.rendererVersion,
      input.fontSha256,
      input.variant,
      `${input.spec.size.widthDots}x${input.spec.size.heightDots}`,
      input.payload,
      canonicalSpecForRenderKey(input.spec),
      canonicalFields(input.fields),
    ].join('|'),
  );
}

/** 批量键输入项：按请求顺序的码 id 与其单件 renderKey。 */
export interface LabelBatchKeyItem {
  /** 码 id。 */
  readonly codeId: string;
  /** 该码的单件 renderKey（由渲染响应头或服务端重算得到）。 */
  readonly renderKey: string;
}

/** 批量键输入。 */
export interface LabelBatchKeyInput {
  /** 模板 id（缺省模板解析链最终解析到的模板 id）。 */
  readonly templateId: string;
  /** 模板宽（dots）。 */
  readonly widthDots: number;
  /** 模板高（dots）。 */
  readonly heightDots: number;
  /** 渲染器版本。 */
  readonly rendererVersion: string;
  /** 字体资产 SHA-256。 */
  readonly fontSha256: string;
  /** 有序逐码条目（未去重/排序，保持请求顺序）。 */
  readonly items: readonly LabelBatchKeyItem[];
}

/**
 * 计算批量 PDF renderKey（公式与设计 §7.3 一致）。
 *
 * @param input 模板/尺寸/版本/有序逐码键。
 * @returns 64 位小写十六进制批量键。
 * @remarks 逐码键由服务端按当前 spec/fields 重算，前端无法伪造「内容已变」的批次键。
 */
export function computeBatchRenderKey(input: LabelBatchKeyInput): string {
  const parts = input.items.map((item) => `${item.codeId}:${item.renderKey}`);
  return sha256(
    [
      BATCH_KEY_PREFIX,
      input.rendererVersion,
      input.fontSha256,
      input.templateId,
      `${input.widthDots}x${input.heightDots}`,
      ...parts,
    ].join('|'),
  );
}

/** 预览键输入。 */
export interface LabelPreviewKeyInput {
  /** 生效 spec（`media` 不参与）。 */
  readonly spec: LabelTemplateSpec;
  /** 字段快照（含样例码/实体数据派生字段）。 */
  readonly fields: LabelFieldsSnapshot;
  /** 渲染器版本。 */
  readonly rendererVersion: string;
  /** 字体资产 SHA-256。 */
  readonly fontSha256: string;
}

/**
 * 计算预览缓存键（不含 `media`）。
 *
 * @param input spec/fields/rendererVersion/fontSha256。
 * @returns 64 位小写十六进制 previewKey。
 * @remarks 字段快照包含短码，故不同实体（不同码）不会互相串名；同一实体内容不变则键稳定，
 * 客户端按 `previewKey` 缓存 10 分钟。
 */
export function computePreviewKey(input: LabelPreviewKeyInput): string {
  return sha256(
    [
      PREVIEW_KEY_PREFIX,
      input.rendererVersion,
      input.fontSha256,
      canonicalSpecForRenderKey(input.spec),
      canonicalFields(input.fields),
    ].join('|'),
  );
}
