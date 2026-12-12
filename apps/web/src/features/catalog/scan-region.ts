/**
 * 实时扫码的取景区域（ROI）计算。
 *
 * 只对扫描框内的像素做条码解码：全帧解码既慢，也容易把画面边缘的包装/屏幕内容误识别。
 * 计算必须考虑 `<video>` 的 `object-fit: cover`：元素比例与视频原始比例不一致时，画面会被
 * 裁切；此时扫描框对应的源像素不等于整帧的同一比例，必须先还原可见区域再取框。
 *
 * 本模块是纯函数，不读取 DOM；真实尺寸由调用方从 video.videoWidth/clientWidth 传入。
 */

/** 相对可见画面的扫描框（左右各留 8%，上下各留 28%，中间 44% 高度）。 */
export interface ScanRoiRatio {
  /** 左边界占可见宽度比例 [0,1)。 */
  x: number;
  /** 上边界占可见高度比例 [0,1)。 */
  y: number;
  /** 宽度占可见宽度比例 (0,1]。 */
  width: number;
  /** 高度占可见高度比例 (0,1]。 */
  height: number;
}

/** 默认扫描框：取画面中间横向条带，覆盖手持时条码最常出现的区域。 */
export const DEFAULT_SCAN_ROI: ScanRoiRatio = {
  x: 0.08,
  y: 0.28,
  width: 0.84,
  height: 0.44,
};

/** 源像素坐标下的扫描区域。 */
export interface ScanRoi {
  /** 左上角 x（源像素，整数）。 */
  x: number;
  /** 左上角 y（源像素，整数）。 */
  y: number;
  /** 宽度（源像素，至少 1）。 */
  width: number;
  /** 高度（源像素，至少 1）。 */
  height: number;
}

/** 把数值限制在 [min, max]。 */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 计算视频源像素坐标中的扫描区域。
 *
 * 计算步骤：
 * 1. 用 `object-fit: cover` 的比例还原「元素中实际可见的源区域」；
 * 2. 在该可见区域内按 {@link ScanRoiRatio} 取框；
 * 3. 取整并夹紧到源画面边界内，保证 drawImage 不会读到画面外。
 *
 * @param videoWidth 视频原始宽度（像素）。
 * @param videoHeight 视频原始高度（像素）。
 * @param elementWidth 视频元素显示宽度（CSS 像素）；<=0 时按视频原始比例处理。
 * @param elementHeight 视频元素显示高度（CSS 像素）；<=0 时按视频原始比例处理。
 * @param ratio 扫描框比例；默认 {@link DEFAULT_SCAN_ROI}。
 * @returns 源像素坐标下的整数矩形；视频尺寸非法时返回 1×1 的安全区域。
 */
export function sourceRoiForViewport(
  videoWidth: number,
  videoHeight: number,
  elementWidth: number,
  elementHeight: number,
  ratio: ScanRoiRatio = DEFAULT_SCAN_ROI,
): ScanRoi {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth <= 0 ||
    videoHeight <= 0
  ) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const safeRatio: ScanRoiRatio = {
    x: clamp(Number.isFinite(ratio.x) ? ratio.x : 0, 0, 0.99),
    y: clamp(Number.isFinite(ratio.y) ? ratio.y : 0, 0, 0.99),
    width: clamp(Number.isFinite(ratio.width) ? ratio.width : 1, 0.01, 1),
    height: clamp(Number.isFinite(ratio.height) ? ratio.height : 1, 0.01, 1),
  };
  const hasElementSize =
    Number.isFinite(elementWidth) &&
    Number.isFinite(elementHeight) &&
    elementWidth > 0 &&
    elementHeight > 0;
  // 拿不到元素尺寸（首帧/测试替身）时按整帧可见处理。
  const coverScale = hasElementSize
    ? Math.max(elementWidth / videoWidth, elementHeight / videoHeight)
    : 1;
  const visibleWidth = hasElementSize ? elementWidth / coverScale : videoWidth;
  const visibleHeight = hasElementSize ? elementHeight / coverScale : videoHeight;
  const visibleX = (videoWidth - visibleWidth) / 2;
  const visibleY = (videoHeight - visibleHeight) / 2;

  const left = visibleX + visibleWidth * safeRatio.x;
  const top = visibleY + visibleHeight * safeRatio.y;
  const width = Math.min(visibleWidth * safeRatio.width, videoWidth - Math.max(0, left));
  const height = Math.min(visibleHeight * safeRatio.height, videoHeight - Math.max(0, top));

  const x = clamp(Math.floor(left), 0, Math.max(0, videoWidth - 1));
  const y = clamp(Math.floor(top), 0, Math.max(0, videoHeight - 1));
  return {
    x,
    y,
    width: Math.max(1, Math.min(Math.ceil(width), videoWidth - x)),
    height: Math.max(1, Math.min(Math.ceil(height), videoHeight - y)),
  };
}
