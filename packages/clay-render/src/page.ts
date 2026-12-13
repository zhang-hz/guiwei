/**
 * 浏览器侧页面运行时（渲染服务通过 `page.addScriptTag` 注入；esbuild 打包为 IIFE）。
 *
 * 页面契约（由渲染服务提供 HTML）：
 * ```html
 * <div id="clay-stage"><canvas id="clay-canvas"></canvas></div>
 * ```
 * - `window.__guiweiClay.setup({ ir, palette?, mood?, modelScale?, rotationY?, theme? })`
 *   构建 hero（归一化 + 灯光 + 圆盘影）与 technical（四相机 + 灯光）两套场景；
 * - `window.__guiweiClay.render({ view, background: 'opaque'|'transparent' })`
 *   配置 renderer 并绘制一帧；hero 把暖色渐变写进 `#clay-stage` 背景（截图即烘底）；
 * - `window.__clayReady` / `window.__renderDone` 供 Playwright 等待。
 *
 * 与客户端一致：复用同一份 `buildScene.ts` / `preset.ts` / `applyClayRendererConfig`。
 */

import * as THREE from "three";

import type { ClayIR, ClayTechnicalViewId } from "./ir.js";
import {
  CLAY_PAGE_SIZE,
  CLAY_PRESET_VERSION,
  CLAY_RENDERER_IMPL_VERSION,
  CLAY_SUPERSAMPLE,
  CLAY_THREE_REVISION,
  CLAY_THREE_VERSION,
  CLAY_VIEW_SET_VERSION,
  clayHeroBackgroundCss,
  type ClayMoodId,
  type ClayThemeId,
} from "./preset.js";
import {
  applyClayRendererConfig,
  configureHeroCamera,
  createStats,
  mountHeroScene,
  mountTechnicalScene,
  type ClayRenderStats,
  type HeroMount,
  type TechnicalMount,
} from "./buildScene.js";

/** setup 入参。 */
export interface ClayPageSetup {
  readonly ir: ClayIR;
  readonly palette?: { readonly primary: string; readonly shadow?: string; readonly [key: string]: string | undefined };
  readonly mood?: ClayMoodId;
  readonly modelScale?: number;
  readonly rotationY?: number;
  readonly theme?: ClayThemeId;
}

/** render 入参。 */
export interface ClayPageShot {
  readonly view: "hero" | ClayTechnicalViewId;
  readonly background?: "opaque" | "transparent";
}

/** 页面 API。 */
export interface ClayPageApi {
  readonly version: string;
  readonly presetVersion: string;
  readonly viewSetVersion: string;
  readonly threeRevision: string;
  setup(input: ClayPageSetup): ClayRenderStats;
  render(shot: ClayPageShot): void;
  stats(): ClayRenderStats | null;
  dispose(): void;
}

/** 页面全局字段。 */
interface ClayPageWindow extends Window {
  __guiweiClay?: ClayPageApi;
  __clayReady?: boolean;
  __renderDone?: boolean;
}

function pageWindow(): ClayPageWindow | null {
  if (typeof window === "undefined") return null;
  return window as unknown as ClayPageWindow;
}

/**
 * 创建页面 API。
 *
 * @param canvas WebGL canvas。
 * @param stage 截图容器（承载 CSS 暖底）。
 */
export function createClayPageApi(canvas: HTMLCanvasElement, stage: HTMLElement): ClayPageApi {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
    powerPreference: "default",
  });
  renderer.setPixelRatio(CLAY_SUPERSAMPLE);
  renderer.setSize(CLAY_PAGE_SIZE, CLAY_PAGE_SIZE, false);
  canvas.style.width = `${CLAY_PAGE_SIZE}px`;
  canvas.style.height = `${CLAY_PAGE_SIZE}px`;
  canvas.style.display = "block";
  stage.style.position = "relative";
  stage.style.width = `${CLAY_PAGE_SIZE}px`;
  stage.style.height = `${CLAY_PAGE_SIZE}px`;
  stage.style.overflow = "hidden";

  let hero: HeroMount | null = null;
  let technical: TechnicalMount | null = null;
  let lastStats: ClayRenderStats | null = null;
  let heroBackground = "transparent";

  const api: ClayPageApi = {
    version: `${CLAY_RENDERER_IMPL_VERSION}+three/${CLAY_THREE_VERSION}`,
    presetVersion: CLAY_PRESET_VERSION,
    viewSetVersion: CLAY_VIEW_SET_VERSION,
    threeRevision: THREE.REVISION,

    setup(input) {
      if (api.threeRevision !== CLAY_THREE_REVISION) {
        throw new Error(`three 版本不一致：页面 ${api.threeRevision}，期望 ${CLAY_THREE_REVISION}`);
      }
      hero?.dispose();
      technical?.dispose();
      hero = mountHeroScene(input.ir, {
        palette: input.palette,
        mood: input.mood,
        modelScale: input.modelScale,
        rotationY: input.rotationY,
      });
      technical = mountTechnicalScene(input.ir, { mood: input.mood });
      configureHeroCamera(hero.camera, CLAY_PAGE_SIZE, CLAY_PAGE_SIZE);
      applyClayRendererConfig(renderer, "hero", {
        width: CLAY_PAGE_SIZE,
        height: CLAY_PAGE_SIZE,
        pixelRatio: CLAY_SUPERSAMPLE,
      });
      heroBackground = clayHeroBackgroundCss(
        input.palette?.primary ?? input.ir.palette.primary,
        input.theme ?? "porcelain",
      );
      stage.style.background = heroBackground;
      lastStats = createStats(hero, technical, "hero", hero.camera);
      const win = pageWindow();
      if (win !== null) win.__renderDone = false;
      return lastStats;
    },

    render(shot) {
      if (hero === null || technical === null) {
        throw new Error("render 之前必须 setup");
      }
      const transparent = shot.background === "transparent";
      stage.style.background = transparent ? "transparent" : heroBackground;
      renderer.setClearColor(0x000000, 0);
      if (shot.view === "hero") {
        applyClayRendererConfig(renderer, "hero");
        configureHeroCamera(hero.camera, CLAY_PAGE_SIZE, CLAY_PAGE_SIZE);
        renderer.render(hero.scene, hero.camera);
        lastStats = createStats(hero, technical, "hero", hero.camera);
      } else {
        const camera = technical.cameras[shot.view];
        if (camera === undefined) throw new Error(`未知 technical 视角：${shot.view}`);
        applyClayRendererConfig(renderer, "technical");
        renderer.render(technical.scene, camera);
        lastStats = createStats(hero, technical, "technical", camera);
      }
      const win = pageWindow();
      if (win !== null) win.__renderDone = true;
    },

    stats() {
      return lastStats;
    },

    dispose() {
      hero?.dispose();
      technical?.dispose();
      hero = null;
      technical = null;
      renderer.dispose();
    },
  };
  return api;
}

/** 默认页面 DOM（不存在则创建）。 */
function ensureDom(): { canvas: HTMLCanvasElement; stage: HTMLElement } {
  const doc = document;
  let stage = doc.getElementById("clay-stage");
  if (stage === null) {
    stage = doc.createElement("div");
    stage.id = "clay-stage";
    doc.body.appendChild(stage);
  }
  let canvas = doc.getElementById("clay-canvas") as HTMLCanvasElement | null;
  if (canvas === null) {
    canvas = doc.createElement("canvas");
    canvas.id = "clay-canvas";
    stage.appendChild(canvas);
  }
  return { canvas, stage };
}

/**
 * 安装页面 API（注入后自动执行）。返回 API 便于测试。
 */
export function installClayPage(): ClayPageApi {
  const { canvas, stage } = ensureDom();
  const api = createClayPageApi(canvas, stage);
  const win = pageWindow();
  if (win !== null) {
    win.__guiweiClay = api;
    win.__clayReady = true;
  }
  return api;
}

// 浏览器页面加载即安装；Node/tsc 类型检查时无 window/document。
if (typeof window !== "undefined" && typeof document !== "undefined") {
  installClayPage();
}
