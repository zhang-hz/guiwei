/**
 * 标签介质尺寸换算与校准指引（纯函数，无 I/O）。
 *
 * 职责：统一「布局尺寸 dots ↔ 标称毫米 ↔ 校准后打印指引毫米」的唯一换算与 1 位小数舍入规则，
 * 供服务端模板校验（`spec-policy`）、渲染器 spec 校验（`render/validate`）与前端打印指引/编辑器
 * 共用，避免同一 spec 在三端得到不同数值。
 *
 * 权威：`docs/architecture/implementation/data-and-api.md` §4.9（介质档案与校准口径）、
 * `docs/design/pages/label-template-editor.md`（介质与校准）；`docs/design/pages/label-sheet.md`（打印指引）。
 *
 * 边界：只做确定性数值换算；范围拦截与 422 聚合由 `spec-policy` 负责；不读写存储、不读时钟。
 *
 * 关键不变量：
 * - 1 mm = 8 dots（203dpi 下 0.125mm/dot 的整 mm 近似），所有指引数值保留 1 位小数；
 * - `media.print.widthMm/heightMm` 存"指引实际输入值" = 标称 mm × (1 + permille/1000)（1 位小数），
 *   所以校准修正参与指引与校验、但不参与 renderKey/渲染字节；
 * - 换算使用未舍入的标称值（dots/8）再舍入 1 位小数，避免双重舍入漂移。
 */

/** 打印分辨率换算：1 mm = 8 dots（203dpi）。 */
export const DOTS_PER_MM = 8;

/**
 * 尺寸 dots → 标称毫米（1 位小数）。
 *
 * @param dots 布局尺寸（整数 dots）。
 * @returns 标称毫米（1 位小数）。
 */
export function nominalMmFromDots(dots: number): number {
  return roundMm(dots / DOTS_PER_MM);
}

/**
 * 尺寸 dots + 校准修正 → 打印指引毫米（1 位小数）。
 *
 * @param dots 布局尺寸（整数 dots）。
 * @param correctionPermille 校准修正（千分比，-100..100，即 ±10%）。
 * @returns 指引中输入给打印 App 的毫米值（1 位小数）。
 * @remarks 与 {@link nominalMmFromDots} 的关系：`dots=480, permille=0 → 60`；
 * `dots=480, permille=50 → 63`（60 × 1.05）。
 */
export function calibratedMmFromDots(dots: number, correctionPermille: number): number {
  return roundMm((dots / DOTS_PER_MM) * (1 + correctionPermille / 1000));
}

/**
 * 模板尺寸与打印修正 → 打印指引宽高（毫米，1 位小数）。
 *
 * @param size 布局尺寸 dots。
 * @param print 打印修正（只读取 permille 字段）。
 * @returns 指引宽高。
 */
export function printGuideMm(
  size: { readonly widthDots: number; readonly heightDots: number },
  print: { readonly widthCorrectionPermille: number; readonly heightCorrectionPermille: number },
): { widthMm: number; heightMm: number } {
  return {
    widthMm: calibratedMmFromDots(size.widthDots, print.widthCorrectionPermille),
    heightMm: calibratedMmFromDots(size.heightDots, print.heightCorrectionPermille),
  };
}

/** 保留 1 位小数（四舍五入；避免 -0）。 */
function roundMm(mm: number): number {
  const rounded = Math.round(mm * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}
