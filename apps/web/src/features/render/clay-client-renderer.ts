/**
 * 浏览器端 Clay 渲染器：消费 `@guiwei/clay-render` 共享场景/预设，离屏渲染 hero/thumb 与四技术视图。
 *
 * 职责：把领取到的任务 IR 渲染为 WebP 字节 + sha256 + 尺寸 + 单视图耗时；几何、材质、灯光、
 * 相机与预设全部来自共享渲染包，Web 不再复制实现。
 *
 * 边界：仅在浏览器（需要 canvas/WebGL）调用；WebGL 不可用时 daemon 不注册客户端，由服务端兜底。
 * 失败（上下文丢失/尺寸不符/视图缺失）抛 Error，由 daemon 释放任务并交给服务端渲染。
 *
 * 依赖方向：只依赖 `@guiwei/clay-render`、three 与同目录协议；禁止在 Web 内重建几何/相机。
 *
 * 关键不变量：五视图使用共享 technical 相机集合；两次渲染同一任务必须得到相同 sha256；
 * hero 画布底色使用共享常量，不自立画质/颜色路径。
 */
import * as THREE from 'three';

import {
  CLAY_HERO_CANVAS_BACKGROUND,
  CLAY_HERO_OUTPUT,
  CLAY_TECHNICAL_PRESET,
  applyClayRendererConfig,
  createGeometryCache,
  mountHeroScene,
  mountTechnicalScene,
  parseClayIR,
  type ClayIR as RenderClayIR,
} from '@guiwei/clay-render';

import { cloneClayIr } from '../clay/color-remap';
import type { ClayIR } from '../clay/types';

import {
  CLAY_WEB_CLIENT_RENDERER_VERSION,
  assertClaimTaskUsable,
  expectedViewsOf,
  sha256HexBrowser,
  type ClayClientRenderer,
  type RenderedImageView,
} from './client-protocol';
import type { ClayRenderClaimTask, ClayRenderClientView } from '@guiwei/shared/schemas/clay-render-client';

/** 渲染器选项。 */
export interface ThreeClayClientRendererOptions {
  /** 主图边长（默认共享 hero 输出规格）。 */
  readonly size?: number;
  /** WebP 质量（默认共享 hero 输出规格；不静默降质）。 */
  readonly webpQuality?: number;
}

/** 技术视图 id 集合（共享 technical 预设）。 */
const TECHNICAL_VIEWS = new Set<ClayRenderClientView>(['front', 'right', 'back', 'left']);

/** 渲染画布（主线程 HTMLCanvasElement 或 Worker OffscreenCanvas）。 */
export type ClayRenderCanvas = HTMLCanvasElement | OffscreenCanvas;

/** 统一画布表面：WebP 编码与缩略图绘制对两种画布同构。 */
export interface ClayCanvasSurface {
  readonly canvas: ClayRenderCanvas;
  toWebp(quality: number): Promise<Uint8Array>;
  drawFrom(source: ClayRenderCanvas, width: number, height: number, target: number): void;
  reset(): void;
}

/**
 * 创建渲染画布：优先 OffscreenCanvas（可在 Web Worker 中离屏渲染），
 * 回退主线程 `<canvas>`。两者都走同一套 three 场景/相机/预设。
 *
 * @param width 画布宽（像素）。
 * @param height 画布高（像素）。
 * @returns 统一画布表面。
 */
export function createCanvasSurface(width: number, height: number): ClayCanvasSurface {
  // 主线程优先 HTMLCanvas（兼容性最好）；Worker 无 document，使用 OffscreenCanvas。
  const canvas: ClayRenderCanvas =
    typeof document === 'undefined' && typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : (() => {
          const element = document.createElement('canvas');
          element.width = width;
          element.height = height;
          return element;
        })();
  return {
    canvas,
    toWebp(quality: number): Promise<Uint8Array> {
      if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
        return canvas.convertToBlob({ type: 'image/webp', quality }).then(async (blob) => {
          if (blob === null) throw new Error('OffscreenCanvas.convertToBlob 返回空（WebP 编码失败）');
          return new Uint8Array(await blob.arrayBuffer());
        });
      }
      const element = canvas as HTMLCanvasElement;
      return new Promise((resolve, reject) => {
        element.toBlob(
          (blob) => {
            if (blob === null) {
              reject(new Error('canvas.toBlob 返回空（WebP 编码失败）'));
              return;
            }
            void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
          },
          'image/webp',
          quality,
        );
      });
    },
    drawFrom(source, sourceWidth, sourceHeight, target): void {
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('2D canvas 不可用（缩略图生成失败）');
      context.imageSmoothingQuality = 'high';
      context.drawImage(source as CanvasImageSource, 0, 0, sourceWidth, sourceHeight, 0, 0, target, target);
    },
    reset(): void {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

/** 检测 WebGL2 可用性（客户端注册前调用；P0 只接受 WebGL2）。 */
export function isWebglAvailable(): boolean {
  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      return canvas.getContext('webgl2') !== null;
    }
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(1, 1).getContext('webgl2') !== null;
    }
    return false;
  } catch {
    return false;
  }
}

/** 组装单视图产物（尺寸/格式/sha/耗时身份）。 */
async function toViewImage(
  view: ClayRenderClientView,
  width: number,
  height: number,
  bytes: Uint8Array,
  renderMs: number,
): Promise<RenderedImageView> {
  const sha256 = await sha256HexBrowser(bytes);
  return { view, width, height, mime: 'image/webp', sha256, bytes, renderMs };
}

/** 校验并克隆任务 IR（避免共享校验默认值回写领取结果）。 */
function toRenderIr(raw: unknown): RenderClayIR {
  return parseClayIR(cloneClayIr(raw as ClayIR)) as unknown as RenderClayIR;
}

/**
 * 创建 three WebGL 客户端渲染器（每客户端一个实例；渲染按任务串行）。
 *
 * @param options 尺寸/质量。
 * @returns `ClayClientRenderer` 实现。
 */
export function createThreeClayClientRenderer(options: ThreeClayClientRendererOptions = {}): ClayClientRenderer {
  const size = options.size ?? CLAY_HERO_OUTPUT.heroSize;
  const quality = options.webpQuality ?? CLAY_HERO_OUTPUT.quality;
  const thumbSize = CLAY_HERO_OUTPUT.thumbSize;
  return {
    async render(task: ClayRenderClaimTask): Promise<ReadonlyMap<ClayRenderClientView, RenderedImageView>> {
      assertClaimTaskUsable(task);
      const ir = toRenderIr(task.ir);
      const views = expectedViewsOf(task);
      const surface = createCanvasSurface(size, size);
      const renderer = new THREE.WebGLRenderer({
        canvas: surface.canvas as HTMLCanvasElement,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
      const geometryCache = createGeometryCache();
      const images = new Map<ClayRenderClientView, RenderedImageView>();
      try {
        renderer.setPixelRatio(1);
        renderer.setSize(size, size, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        const wantHero = views.includes('hero');
        const wantThumb = views.includes('thumb');
        if (wantHero || wantThumb) {
          applyClayRendererConfig(renderer, 'hero');
          const mounted = mountHeroScene(ir, { geometryCache });
          try {
            renderer.setClearColor(new THREE.Color(CLAY_HERO_CANVAS_BACKGROUND), 1);
            const startedAt = Date.now();
            renderer.render(mounted.scene, mounted.camera);
            const heroBytes = await surface.toWebp(quality);
            const heroMs = Date.now() - startedAt;
            if (wantHero) images.set('hero', await toViewImage('hero', size, size, heroBytes, heroMs));
            if (wantThumb) {
              const thumbStartedAt = Date.now();
              const thumbSurface = createCanvasSurface(thumbSize, thumbSize);
              thumbSurface.drawFrom(surface.canvas, size, size, thumbSize);
              images.set(
                'thumb',
                await toViewImage(
                  'thumb',
                  thumbSize,
                  thumbSize,
                  await thumbSurface.toWebp(quality),
                  Date.now() - thumbStartedAt,
                ),
              );
              thumbSurface.reset();
            }
          } finally {
            mounted.dispose();
          }
        }
        const technical = views.filter((view): view is 'front' | 'right' | 'back' | 'left' => TECHNICAL_VIEWS.has(view));
        if (technical.length > 0) {
          applyClayRendererConfig(renderer, 'technical');
          const mounted = mountTechnicalScene(ir, { geometryCache });
          try {
            renderer.setClearColor(0x000000, 0);
            for (const view of technical) {
              const camera = mounted.cameras[view];
              if (camera === undefined) throw new Error(`共享 technical 预设缺少视图相机：${view}`);
              const startedAt = Date.now();
              renderer.render(mounted.scene, camera);
              const bytes = await surface.toWebp(quality);
              images.set(view, await toViewImage(view, size, size, bytes, Date.now() - startedAt));
            }
          } finally {
            mounted.dispose();
          }
        }
        if (images.size !== views.length) {
          throw new Error(`渲染产物视图不完整：期望 ${views.length}，实际 ${images.size}`);
        }
        return images;
      } finally {
        geometryCache.clear();
        renderer.dispose();
        renderer.forceContextLoss();
        surface.reset();
      }
    },
  };
}

/** 渲染器版本（上传回执用；与服务端校验前缀一致）。 */
export const CLAY_WEB_RENDERER_VERSION = CLAY_WEB_CLIENT_RENDERER_VERSION;

/** 共享 technical 输出规格（尺寸/格式/画质）。 */
export const CLAY_CLIENT_TECHNICAL_OUTPUT = CLAY_TECHNICAL_PRESET.output;
