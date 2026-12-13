/**
 * Clay 场景 PNG 导出（features/clay）。
 *
 * 用途（08 §5.1/§5.3）：管理台模型详情「导出 PNG」、卡片/审查取图。
 * 约束：
 * - dpr ≤ 2（显式封顶，不静默降质）；最小导出尺寸 1024×768；
 * - 只读导出：结束后恢复 renderer 的尺寸/像素比/清屏色；
 * - `preserveDrawingBuffer:false` 时必须在同一帧内读回：先同步 render 再 toBlob。
 */

import { Color, Vector2, type Camera, type Scene, type WebGLRenderer } from "three";

import type { CaptureClayPngOptions, ResolvedCaptureTarget } from "./types";

/** 导出最小尺寸。 */
export const CLAY_PNG_MIN_WIDTH = 1024;
export const CLAY_PNG_MIN_HEIGHT = 768;
/** dpr 上限。 */
export const CLAY_PNG_MAX_DPR = 2;

/**
 * 归一化 PNG 导出规格（纯函数，可单测）。
 *
 * @param options 用户选项。
 * @returns 合法尺寸/像素比/背景。
 */
export function resolveCaptureTarget(options: CaptureClayPngOptions = {}): ResolvedCaptureTarget {
  const width = Math.max(CLAY_PNG_MIN_WIDTH, Math.round(options.width ?? CLAY_PNG_MIN_WIDTH));
  const height = Math.max(CLAY_PNG_MIN_HEIGHT, Math.round(options.height ?? CLAY_PNG_MIN_HEIGHT));
  const rawDpr = options.dpr ?? 1;
  const dpr = Math.min(CLAY_PNG_MAX_DPR, Math.max(1, Math.round(rawDpr * 100) / 100));
  return {
    width,
    height,
    dpr,
    backgroundColor: options.backgroundColor === undefined ? null : options.backgroundColor,
  };
}

/**
 * 生成导出文件名：`<prefix>-YYYYMMDD-HHmmss.png`（UTC；跨平台安全字符）。
 *
 * @param prefix 前缀（默认 `clay-model`）。
 * @param date 时间（默认当前；测试注入固定值）。
 */
export function clayPngFileName(prefix = "clay-model", date: Date = new Date()): string {
  const safePrefix =
    prefix
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/gu, "-")
      .replace(/^-+|-+$/gu, "")
      .slice(0, 60) || "clay-model";
  const pad = (value: number): string => value.toString().padStart(2, "0");
  const stamp =
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  return `${safePrefix}-${stamp}.png`;
}

/** canvas → PNG Blob 的 Promise 包装。 */
function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob === null) {
          reject(new Error("导出 PNG 失败：canvas.toBlob 返回 null"));
          return;
        }
        resolve(blob);
      }, "image/png");
    } catch (error: unknown) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/**
 * 把当前 three 场景渲染为 PNG Blob。
 *
 * @param renderer three WebGLRenderer（由 `<ClayScene onRendererReady/>` 提供）。
 * @param scene 场景。
 * @param camera 相机。
 * @param options 尺寸/dpr/背景。
 * @returns PNG Blob。
 */
export async function captureClayPng(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  options: CaptureClayPngOptions = {},
): Promise<Blob> {
  const target = resolveCaptureTarget(options);
  const canvas = renderer.domElement;
  if (typeof HTMLCanvasElement === "undefined" || !(canvas instanceof HTMLCanvasElement)) {
    throw new Error("导出 PNG 失败：renderer.domElement 不是 canvas");
  }
  const previousPixelRatio = renderer.getPixelRatio();
  const previousSize = renderer.getSize(new Vector2());
  const previousClearColor = renderer.getClearColor(new Color()).clone();
  const previousClearAlpha = renderer.getClearAlpha();
  try {
    renderer.setPixelRatio(target.dpr);
    renderer.setSize(target.width, target.height, false);
    if (target.backgroundColor === null) {
      renderer.setClearColor(0x000000, 0);
    } else {
      renderer.setClearColor(new Color(target.backgroundColor), 1);
    }
    renderer.render(scene, camera);
    return await canvasToBlob(canvas);
  } finally {
    renderer.setPixelRatio(previousPixelRatio);
    renderer.setSize(previousSize.x, previousSize.y, false);
    renderer.setClearColor(previousClearColor, previousClearAlpha);
  }
}

/**
 * 导出 PNG DataURL（便于预览/下载兜底）。
 */
export async function captureClayPngDataUrl(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  options: CaptureClayPngOptions = {},
): Promise<string> {
  const blob = await captureClayPng(renderer, scene, camera, options);
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("导出 PNG 失败：FileReader 结果非字符串"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("导出 PNG 失败：FileReader 错误"));
    reader.readAsDataURL(blob);
  });
}

/**
 * 触发浏览器下载 PNG。
 */
export function downloadClayPng(blob: Blob, fileName: string = clayPngFileName()): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
