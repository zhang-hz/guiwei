/**
 * 标签渲染验收脚本的共享上下文：路径常量、断言收集、证据写入、计时统计与字段夹具。
 *
 * 职责：集中保存证据/样张/字体目录，提供 `check`/`checkClose` 断言收集、JSON/二进制证据写入、
 * 计时统计与模板 spec/字段快照构造，供 `verify-label-render.mjs` 入口与各板块模块共用。
 *
 * 边界：不渲染标签、不执行板块级断言、不访问网络/数据库；不进入生产依赖。
 * 依赖方向：仅依赖 `node:*` 标准库与 `../../src/modules/labels/fields.ts`；只被脚本入口和
 * 各板块模块引用，禁止反向依赖入口或板块模块。
 *
 * 关键不变量：
 * - `REPO_ROOT` 由本文件所在 `scripts/lib` 向上四级定位仓库根；
 * - 失败明细与断言计数在进程内共享：每次 `check` 只计一次，失败不中断后续板块；
 * - JSON 证据覆盖写（2 空格缩进 + 末尾换行），样张按相对路径自动建目录。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildLabelFields } from '../../src/modules/labels/fields.ts';

/** 仓库根目录。 */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
/** 证据目录（gitignored）。 */
export const ARTIFACT_DIR = path.join(REPO_ROOT, '.artifacts/wave-086-s3');
/** 样张目录。 */
export const SAMPLE_DIR = path.join(ARTIFACT_DIR, 'samples');
/** 字体资产目录。 */
export const FONT_ASSET_DIR = path.join(REPO_ROOT, 'packages/backend/src/modules/labels/render/assets');
/** 生产 origin（载荷 49 字节，与真机一致）。 */
export const PUBLIC_ORIGIN = 'https://abcde.example.invalid';

/** 失败项（每条含分组/名称/详情；由 `check` 追加，入口统一汇总并决定退出码）。 */
export const failures = [];
/** 断言计数。 */
let assertionCount = 0;

/**
 * 断言辅助：记录通过/失败，不中断整个脚本（收集全部缺陷后统一失败）。
 *
 * @param condition 断言条件。
 * @param group 分组名（写入失败明细）。
 * @param label 断言说明。
 * @param detail 失败附加信息。
 */
export function check(condition, group, label, detail = '') {
  assertionCount += 1;
  if (condition) return;
  failures.push({ group, label, detail: String(detail) });
  console.log(`  ✗ [${group}] ${label}${detail === '' ? '' : ` — ${detail}`}`);
}

/**
 * 数值近似断言：|actual - expected| ≤ tolerance 时通过。
 *
 * @param actual 实际值。
 * @param expected 期望值。
 * @param tolerance 允许误差（与 actual/expected 同单位）。
 * @param group 分组名（写入失败明细）。
 * @param label 断言说明。
 */
export function checkClose(actual, expected, tolerance, group, label) {
  check(Math.abs(actual - expected) <= tolerance, group, label, `actual=${actual} expected=${expected}`);
}

/**
 * 执行并捕获异步函数抛出的错误。
 *
 * @param fn 返回 Promise 的被测函数。
 * @returns 捕获到的错误；未抛错时为 null。
 */
export async function expectThrow(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  return null;
}

/**
 * 写入 JSON 证据（2 空格缩进 + 末尾换行）。
 *
 * @param name 相对证据目录的文件名。
 * @param value 可 JSON 序列化的证据对象。
 * @returns 写入文件的绝对路径。
 */
export async function writeJson(name, value) {
  const filePath = path.join(ARTIFACT_DIR, name);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return filePath;
}

/**
 * 写入二进制样张。
 *
 * @param relativePath 相对样张目录的路径（自动创建父目录）。
 * @param buffer 样张字节（PNG/PDF/JPEG）。
 * @returns 写入文件的绝对路径。
 */
export async function writeBinary(relativePath, buffer) {
  const filePath = path.join(SAMPLE_DIR, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, buffer);
  return filePath;
}

/**
 * 取高精度时间戳。
 *
 * @returns `performance.now()` 毫秒值。
 */
export function now() {
  return performance.now();
}

/**
 * 计算耗时统计。
 *
 * @param samples 毫秒样本数组（调用方保证非空）。
 * @returns avg/p50/p95/min/max 统计（毫秒，保留 3 位小数）。
 */
export function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  const percentile = (ratio) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
  return {
    count: sorted.length,
    avgMs: Number((sum / sorted.length).toFixed(3)),
    p50Ms: Number(percentile(0.5).toFixed(3)),
    p95Ms: Number(percentile(0.95).toFixed(3)),
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
  };
}

/** 尺寸预设与介质预设映射。 */
const MEDIA_BY_SIZE = new Map([
  ['320x240', 'media-40x30-gap'],
  ['360x240', 'media-45x30-gap'],
  ['384x240', 'media-48x30-gap'],
  ['384x320', 'media-48x40-gap'],
  ['240x320', 'media-30x40-gap'],
]);

/**
 * 构造模板 spec（布局容量验收固定 7/6pt 以便全槽位排入 30mm；可覆盖槽位）。
 *
 * @param options 尺寸/版式/种类/槽位覆盖/介质覆盖。
 * @returns 完整 `LabelTemplateSpec`。
 */
export function makeSpec(options) {
  const {
    widthDots,
    heightDots,
    kind = 'item',
    layout = 'standard',
    fields = {},
    media = {},
  } = options;
  const presetId = MEDIA_BY_SIZE.get(`${widthDots}x${heightDots}`) ?? 'custom';
  const baseFields = {
    name: { enabled: true, sizePt: 7, maxLines: 4, align: 'left' },
    location: { enabled: layout !== 'minimal', sizePt: 6, maxLines: 2, align: 'left' },
    meta: { enabled: false, sizePt: 5.5 },
    footer: { enabled: false, text: '', sizePt: 5.5 },
    separator: false,
  };
  return {
    format: 1,
    dpi: 203,
    kind,
    layout,
    size: { widthDots, heightDots },
    media: {
      presetId,
      paper: 'gap',
      material: 'thermal',
      print: {
        widthMm: widthDots / 8,
        heightMm: heightDots / 8,
        widthCorrectionPermille: 0,
        heightCorrectionPermille: 0,
      },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: '',
      ...media,
    },
    fields: {
      ...baseFields,
      ...fields,
      name: { ...baseFields.name, ...fields.name },
      location: { ...baseFields.location, ...fields.location },
      meta: { ...baseFields.meta, ...fields.meta },
      footer: { ...baseFields.footer, ...fields.footer },
    },
  };
}

/**
 * 构造字段快照（复用 S2 `buildLabelFields`，保证与生产同源）。
 *
 * @param spec 模板 spec。
 * @param content 实体字段值。
 * @returns 字段快照与警告。
 */
export function fieldsOf(spec, content) {
  return buildLabelFields(spec, {
    name: content.name,
    location: content.location ?? null,
    meta: content.meta ?? null,
    footer: content.footer ?? null,
    shortCode: content.code,
  });
}

/**
 * 由版式计划取槽位。
 *
 * @param plan 版式计划（`buildLabelLayout` 结果）。
 * @param id 槽位 id（name/location/meta/footer/separator 等）。
 * @returns 槽位；不存在时为 undefined。
 */
export function slotOf(plan, id) {
  return plan.slots.find((slot) => slot.id === id);
}

/**
 * 取当前断言计数。
 *
 * @returns 已执行的断言条数（每次 `check` 递增 1）。
 */
export function getAssertionCount() {
  return assertionCount;
}
