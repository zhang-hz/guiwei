/**
 * 渲染服务核心：Playwright WebKit 页面载入 `@guiwei/clay-render/page` 预构建产物，
 * 渲染 hero + 4 technical 五帧，sharp 编码为 WebP，返回二进制帧。
 *
 * 设计约束（full-design 06 / 02）：
 * - 无状态：不写文件、不连 DB；持久化由 worker 完成；
 * - 页面零网络：`page.setContent` + `addScriptTag({content})`，请求监听断言；
 * - 真实 2× SSAA：viewport 1024 + deviceScaleFactor 2（drawing buffer 2048），
 *   sharp lanczos3 降采样到 1024（hero/technical）与 512（thumb 由同一 hero 帧派生）；
 * - 默认每次请求独立浏览器（隔离/确定性）；`RENDER_BATCH_REUSE=1` 时复用并周期性重启；
 * - 内部串行队列（RENDER_QUEUE_DEPTH，满则 503），单请求 deadline 超时 504。
 */

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import {
  CLAY_HERO_OUTPUT,
  CLAY_VIEW_ORDER,
  CLAY_VIEW_SET_VERSION,
  CLAY_PRESET_VERSION,
  CLAY_TECHNICAL_PRESET,
  clayRendererVersion,
  parseClayIR,
  parseOverrides,
  parseViews,
  type ClayRenderStats,
  type ClayViewId,
} from "@guiwei/clay-render";
import { webkit } from "playwright";
import type { Browser, Page } from "playwright";
import sharp from "sharp";

import { CLAY_KIT_VERSION, hashIR } from '@guiwei/clay-kit';

import {
  RENDER_SCHEMA_VERSION,
  RendererError,
  buildImageMetas,
  encodeFrame,
  sha256Hex,
  type EncodedRenderResult,
  type RenderImageMeta,
  type RenderReceipt,
  type RenderRequest,
} from "./protocol.js";
import {
  assertRenderInputBudget,
  assertRenderOutput,
  clampRenderDeadline,
  isAllowedRuntimeUrl,
} from "./guard.js";

const require = createRequire(import.meta.url);

/** 渲染服务配置。 */
export interface RenderServiceConfig {
  readonly host: string;
  readonly port: number;
  readonly token: string | null;
  readonly concurrency: number;
  readonly queueDepth: number;
  readonly timeoutMs: number;
  readonly batchReuse: boolean;
  readonly batchRecycle: number;
  readonly pageSize: number;
  readonly supersample: number;
  /** 生产环境必须配置内部 Bearer token；开发/测试可留空。 */
  readonly requireToken: boolean;
}

/** 读取环境变量配置。 */
export function readConfig(env: NodeJS.ProcessEnv = process.env): RenderServiceConfig {
  const number = (name: string, fallback: number): number => {
    const raw = env[name];
    if (raw === undefined || raw.trim().length === 0) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return fallback;
    return value;
  };
  return {
    host: env["RENDER_HOST"] ?? "0.0.0.0",
    port: Math.round(number("RENDER_PORT", 3210)),
    token:
      env["RENDERER_TOKEN"] !== undefined && env["RENDERER_TOKEN"].trim().length > 0
        ? env["RENDERER_TOKEN"].trim()
        : null,
    concurrency: Math.max(1, Math.round(number("RENDER_CONCURRENCY", 1))),
    queueDepth: Math.max(1, Math.round(number("RENDER_QUEUE_DEPTH", 8))),
    timeoutMs: Math.round(number("RENDER_TIMEOUT_MS", 60_000)),
    batchReuse: env["RENDER_BATCH_REUSE"] === "1",
    batchRecycle: Math.round(number("RENDER_BATCH_RECYCLE", 50)),
    pageSize: 1024,
    supersample: 2,
    requireToken: env["NODE_ENV"] === "production",
  };
}

/** 页面 HTML（canvas 由页面运行时确保存在）。 */
const PAGE_HTML = `<!doctype html><html><head><meta charset="utf-8"/>
<style>
  html,body{margin:0;padding:0;background:transparent;overflow:hidden}
  #clay-stage{position:relative;width:1024px;height:1024px;overflow:hidden}
  #clay-canvas{display:block;width:1024px;height:1024px}
</style></head><body>
<div id="clay-stage"><canvas id="clay-canvas"></canvas></div>
</body></html>`;

/** 渲染服务统计（/metrics）。 */
export interface RenderMetrics {
  renders: number;
  failures: number;
  renderMsTotal: number;
  renderMsMax: number;
  lastRenderMs: number;
  queueRejections: number;
  browserRestarts: number;
  active: number;
}

/** 渲染结果（内部）。 */
export interface RenderOutput extends EncodedRenderResult {
  readonly platform: string;
  readonly rendererVersion: string;
}

/**
 * 渲染服务。
 */
export class ClayRenderService {
  private readonly config: RenderServiceConfig;
  private readonly pageRuntimeSource: string;
  private readonly pageRuntimeSha256: string;
  private readonly version: string;
  private readonly platform: string;
  private browser: Browser | null = null;
  private rendersSinceLaunch = 0;
  private queueTail: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private closed = false;
  private readonly metrics: RenderMetrics = {
    renders: 0,
    failures: 0,
    renderMsTotal: 0,
    renderMsMax: 0,
    lastRenderMs: 0,
    queueRejections: 0,
    browserRestarts: 0,
    active: 0,
  };

  /**
   * @param config 配置（缺省从环境变量读取）。
   */
  public constructor(config: RenderServiceConfig = readConfig()) {
    this.config = config;
    const entry = require.resolve("@guiwei/clay-render/page");
    const source = readFileSync(entry, "utf8");
    this.pageRuntimeSource = source;
    this.pageRuntimeSha256 = sha256Hex(Buffer.from(source, "utf8"));
    const manifestPath = join(dirname(entry), "manifest.json");
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { sha256?: string };
      if (typeof manifest.sha256 === "string" && manifest.sha256 !== this.pageRuntimeSha256) {
        throw new Error(`页面产物 sha256 与 manifest 不一致（${manifestPath}）`);
      }
    }
    const playwrightVersion = (require("playwright/package.json") as { version: string }).version;
    const executable = (webkit as unknown as { executablePath(): string }).executablePath();
    const webkitRevision = /webkit-(\d+)/u.exec(executable)?.[1] ?? "unknown";
    this.platform = `${process.platform}-${process.arch}`;
    this.version = clayRendererVersion({
      playwrightVersion,
      webkitRevision,
      sharpVersion: (sharp.versions as Readonly<Record<string, string>>)["sharp"] ?? "unknown",
      platform: this.platform,
    });
  }

  /** 服务版本（含 three/webkit/platform/sharp）。 */
  public get rendererVersion(): string {
    return this.version;
  }

  /** 平台标识。 */
  public get rendererPlatform(): string {
    return this.platform;
  }

  /** 页面产物 sha256（审计/自检）。 */
  public get runtimeSha256(): string {
    return this.pageRuntimeSha256;
  }

  /** 当前指标。 */
  public getMetrics(): RenderMetrics {
    return { ...this.metrics };
  }

  /** 就绪：WebKit 可执行 + 页面产物已加载。 */
  public ready(): { readonly ok: boolean; readonly reason?: string } {
    try {
      const executable = (webkit as unknown as { executablePath(): string }).executablePath();
      if (!existsSync(executable)) return { ok: false, reason: `WebKit 不存在：${executable}` };
      if (this.pageRuntimeSource.length === 0) return { ok: false, reason: "页面产物为空" };
      return { ok: true };
    } catch (error: unknown) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * 渲染一次（串行队列）。
   *
   * @param input 渲染请求。
   * @returns 二进制帧与回执。
   */
  public async render(input: RenderRequest): Promise<RenderOutput> {
    if (this.waiting >= this.config.queueDepth) {
      this.metrics.queueRejections += 1;
      throw new RendererError(503, "RENDER_QUEUE_FULL", "渲染队列已满", true);
    }
    this.waiting += 1;
    const task = this.queueTail.then(
      () => this.renderOnce(input),
      () => this.renderOnce(input),
    );
    this.queueTail = task.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await task;
    } finally {
      this.waiting -= 1;
    }
  }

  private async renderOnce(input: RenderRequest): Promise<RenderOutput> {
    const startedAt = Date.now();
    this.metrics.active += 1;
    try {
      let ir: ReturnType<typeof parseClayIR>;
      let views: ReturnType<typeof parseViews>;
      let overrides: ReturnType<typeof parseOverrides>;
      try {
        assertRenderInputBudget(input);
        views = parseViews(input.views);
        this.validateViews(views);
        ir = parseClayIR(input.ir);
        overrides = parseOverrides(input.overrides);
      } catch (error: unknown) {
        throw new RendererError(
          400,
          "RENDER_INVALID_IR",
          error instanceof Error ? error.message : String(error),
          false,
        );
      }
      const palette = overrides.primaryColor === undefined
        ? ir.palette
        : { ...ir.palette, primary: overrides.primaryColor };
      const checksum = hashIR(ir as never);
      if (input.irHash !== undefined && input.irHash !== checksum) {
        throw new RendererError(409, "RENDER_VERSION_MISMATCH", "irHash 与 IR 内容不一致", false);
      }

      const deadlineMs = clampRenderDeadline(input.deadlineMs, this.config.timeoutMs);
      const browser = await this.acquireBrowser();
      try {
        const render = await this.renderPages(browser, {
          ir,
          palette,
          overrides,
          views,
          theme: input.theme,
          mood: input.mood,
          timeoutMs: deadlineMs,
        });
        const images = buildImageMetas(render.images);
        const renderMs = Date.now() - startedAt;
        const receipt: RenderReceipt = {
          schemaVersion: RENDER_SCHEMA_VERSION,
          requestId: input.requestId ?? `render-${startedAt}`,
          irHash: checksum,
          versions: {
            kitVersion: ir.kitVersion,
            irVersion: ir.version,
            presetVersion: CLAY_PRESET_VERSION,
            viewSetVersion: CLAY_VIEW_SET_VERSION,
            rendererVersion: this.version,
          },
          platform: this.platform,
          renderMs,
          images,
          stats: render.stats,
        };
        const buffers = new Map(render.images.map((image) => [image.name, image.buffer] as const));
        const frame = encodeFrame(receipt, buffers);
        assertRenderOutput(images, buffers, frame);
        this.metrics.renders += 1;
        this.metrics.lastRenderMs = renderMs;
        this.metrics.renderMsTotal += renderMs;
        this.metrics.renderMsMax = Math.max(this.metrics.renderMsMax, renderMs);
        return { receipt, frame, platform: this.platform, rendererVersion: this.version };
      } finally {
        await this.releaseBrowser();
      }
    } catch (error: unknown) {
      this.metrics.failures += 1;
      if (error instanceof RendererError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      if (/timeout|超时/iu.test(message)) {
        throw new RendererError(504, "RENDER_TIMEOUT", message, true);
      }
      if (/WebGL|webgl|context|browser|page/iu.test(message)) {
        throw new RendererError(500, "RENDER_WEBGL_UNAVAILABLE", message, true);
      }
      throw new RendererError(500, "RENDER_INTERNAL", message, true);
    } finally {
      this.metrics.active -= 1;
    }
  }

  private async acquireBrowser(): Promise<Browser> {
    if (this.config.batchReuse && this.browser !== null) {
      if (this.rendersSinceLaunch >= this.config.batchRecycle) {
        await this.closeBrowser();
      } else {
        return this.browser;
      }
    }
    this.browser = await webkit.launch({ headless: true });
    this.rendersSinceLaunch = 0;
    return this.browser;
  }

  private async releaseBrowser(): Promise<void> {
    this.rendersSinceLaunch += 1;
    if (this.config.batchReuse) {
      return;
    }
    await this.closeBrowser();
  }

  private async closeBrowser(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (browser !== null) {
      await browser.close().catch(() => undefined);
      this.metrics.browserRestarts += 1;
    }
  }

  private async renderPages(
    browser: Browser,
    input: {
      readonly ir: ReturnType<typeof parseClayIR>;
      readonly palette: { readonly primary: string; readonly shadow?: string; readonly [key: string]: string | undefined };
      readonly overrides: ReturnType<typeof parseOverrides>;
      readonly views: readonly ClayViewId[];
      readonly theme?: string;
      readonly mood?: string;
      readonly timeoutMs: number;
    },
  ): Promise<{ images: readonly { name: string; buffer: Buffer; width: number; height: number }[]; stats: ClayRenderStats | null }> {
    const deadline = Date.now() + input.timeoutMs;
    const page: Page = await browser.newPage({
      viewport: { width: this.config.pageSize, height: this.config.pageSize },
      deviceScaleFactor: this.config.supersample,
    });
    try {
      const leaks: string[] = [];
      // 页面运行时只允许 data/blob/about 本地资源；路由拦截先于网络栈，外部 URL 不会发出请求。
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (isAllowedRuntimeUrl(url)) {
          void route.continue().catch(() => undefined);
          return;
        }
        leaks.push(url);
        void route.abort().catch(() => undefined);
      });
      page.on("request", (request) => {
        const url = request.url();
        if (!isAllowedRuntimeUrl(url)) leaks.push(url);
      });
      await page.setContent(PAGE_HTML);
      await page.addScriptTag({ content: this.pageRuntimeSource });
      await page.waitForFunction(() => (window as unknown as { __clayReady?: boolean }).__clayReady === true, undefined, {
        timeout: Math.max(1_000, Math.min(30_000, deadline - Date.now())),
      });
      const stats = (await page.evaluate(
        (payload) => (window as unknown as { __guiweiClay: { setup(value: unknown): unknown } }).__guiweiClay.setup(payload),
        {
          ir: input.ir,
          palette: input.palette,
          mood: input.mood ?? "porcelain",
          modelScale: input.overrides.scale ?? 1,
          rotationY: input.overrides.rotationY ?? 0,
          theme: input.theme ?? "porcelain",
        },
      )) as ClayRenderStats | null;

      const images: { name: string; buffer: Buffer; width: number; height: number }[] = [];
      const requested = new Set(input.views);
      if (requested.has("hero")) {
        const heroPng = await this.shoot(page, "hero", false, deadline);
        const hero = await sharp(heroPng).resize(1024, 1024, { fit: "contain", kernel: "lanczos3" }).webp({
          quality: CLAY_HERO_OUTPUT.quality,
          alphaQuality: CLAY_HERO_OUTPUT.alphaQuality,
          effort: CLAY_HERO_OUTPUT.effort,
        }).toBuffer();
        const thumb = await sharp(heroPng).resize(CLAY_HERO_OUTPUT.thumbSize, CLAY_HERO_OUTPUT.thumbSize, {
          fit: "contain",
          kernel: "lanczos3",
        }).webp({
          quality: CLAY_HERO_OUTPUT.quality,
          alphaQuality: CLAY_HERO_OUTPUT.alphaQuality,
          effort: CLAY_HERO_OUTPUT.effort,
        }).toBuffer();
        if (thumb.byteLength > CLAY_HERO_OUTPUT.thumbMaxBytes) {
          throw new RendererError(500, "RENDER_ASSET_TOO_LARGE", `thumb 超限：${thumb.byteLength}`, false);
        }
        images.push({ name: "hero", buffer: hero, width: 1024, height: 1024 });
        images.push({ name: "thumb", buffer: thumb, width: 512, height: 512 });
      }
      for (const view of CLAY_TECHNICAL_PRESET.views) {
        if (!requested.has(view.id)) continue;
        const png = await this.shoot(page, view.id, true, deadline);
        const buffer = await sharp(png).resize(1024, 1024, { fit: "contain", kernel: "lanczos3" }).webp({
          quality: CLAY_HERO_OUTPUT.quality,
          alphaQuality: CLAY_HERO_OUTPUT.alphaQuality,
          effort: CLAY_HERO_OUTPUT.effort,
        }).toBuffer();
        images.push({ name: view.id, buffer, width: 1024, height: 1024 });
      }
      if (leaks.length > 0) {
        throw new RendererError(500, "RENDER_WEBGL_UNAVAILABLE", `渲染页面出现网络请求：${leaks[0]}`, false);
      }
      return { images, stats };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  private validateViews(views: readonly ClayViewId[]): void {
    if (views.length === 0) {
      throw new RendererError(400, "RENDER_INVALID_IR", "views 不能为空", false);
    }
    for (const view of views) {
      if (!CLAY_VIEW_ORDER.includes(view)) {
        throw new RendererError(400, "RENDER_INVALID_IR", `未知视角：${view}`, false);
      }
    }
  }

  private async shoot(page: Page, view: ClayViewId, transparent: boolean, deadline: number): Promise<Buffer> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new RendererError(504, "RENDER_TIMEOUT", `渲染超时（视角 ${view}）`, true);
    }
    await page.evaluate(
      (payload) => (window as unknown as { __guiweiClay: { render(value: unknown): void } }).__guiweiClay.render(payload),
      { view, background: transparent ? "transparent" : "opaque" },
    );
    await page.waitForFunction(() => (window as unknown as { __renderDone?: boolean }).__renderDone === true, undefined, {
      timeout: Math.max(1_000, Math.min(20_000, deadline - Date.now())),
    });
    const screenshot = page.locator("#clay-stage").screenshot({
      type: "png",
      ...(transparent ? { omitBackground: true } : {}),
    });
    return Promise.race([
      screenshot,
      new Promise<Buffer>((_resolve, reject) => {
        setTimeout(() => reject(new RendererError(504, "RENDER_TIMEOUT", `截图超时（视角 ${view}）`, true)), Math.max(1_000, deadline - Date.now()));
      }),
    ]);
  }

  /** 渲染一个最小测试 IR 并返回元数据（集成测试/自检用）。 */
  public async selfCheck(): Promise<{ readonly ok: boolean; readonly images: readonly RenderImageMeta[]; readonly rendererVersion: string }> {
    const output = await this.render({ ir: TEST_IR as never, irHash: undefined, requestId: "self-check" });
    return { ok: true, images: output.receipt.images, rendererVersion: output.receipt.versions.rendererVersion };
  }

  /** 关闭浏览器（服务停止时）。 */
  public async close(): Promise<void> {
    this.closed = true;
    await this.closeBrowser();
  }

  /** 是否已关闭（HTTP 层用于拒新请求）。 */
  public get isClosed(): boolean {
    return this.closed;
  }
}

/** 集成测试/自检使用的固定 IR（覆盖 15 类基础形状与新增参数；含 kit 3 四类路径节点）。 */
export const TEST_IR = {
  format: "guiwei.clay.scene",
  version: 2,
  kitVersion: CLAY_KIT_VERSION,
  units: "cm",
  palette: {
    primary: "#C9805C",
    secondary: "#b87856",
    accent: "#d49a74",
    paper: "#f2ecdf",
    ink: "#2d3138",
    light: "#fffaf0",
    dark: "#2a2118",
    rubber: "#3b3732",
    glow: "#ffcf70",
  },
  root: {
    kind: "group",
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    children: [
      {
        kind: "box",
        transform: { position: [-12, 3, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        size: [6, 6, 6],
        radius: 0,
        chamfer: 0.8,
        smoothness: 3,
        material: { color: "#c9805c", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "cylinder",
        transform: { position: [-4, 4, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        radius: 2.4,
        radiusTop: 1.2,
        height: 8,
        segments: 24,
        material: { color: "#b87856", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "sphere",
        transform: { position: [4, 4, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        radius: 3,
        widthSegments: 20,
        heightSegments: 16,
        thetaStart: 0,
        thetaLength: 1.5708,
        material: { color: "#d49a74", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "lathe",
        transform: { position: [12, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        points: [[0, 0], [2.4, 0.4], [2.8, 2], [2.4, 5], [0, 6]],
        segments: 28,
        material: { color: "#f2ecdf", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "torus",
        transform: { position: [-12, 10, 0], rotation: [1.5708, 0, 0], scale: [1, 1, 1] },
        radius: 2.4,
        tube: 0.6,
        radialSegments: 8,
        tubularSegments: 24,
        arc: 3.1416,
        material: { color: "#2d3138", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "circle",
        transform: { position: [-4, 10, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        radius: 2.4,
        innerRadius: 1.2,
        segments: 24,
        material: { color: "#fffaf0", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "plate",
        transform: { position: [4, 10, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        points: [[-2.4, -2.4], [2.4, -2.4], [2.4, 2.4], [-2.4, 2.4]],
        holes: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]],
        thickness: 0.8,
        material: { color: "#ffcf70", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "wedge",
        transform: { position: [12, 10, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        size: [6, 4],
        height: 4,
        frontHeight: 0.8,
        material: { color: "#3b3732", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "capsule",
        transform: { position: [-12, 16, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        radius: 1.2,
        length: 3,
        radialSegments: 24,
        capSegments: 8,
        material: { color: "#c9805c", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "tube",
        transform: { position: [-4, 17, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        outerRadius: 2,
        innerRadius: 1.2,
        height: 5,
        segments: 24,
        material: { color: "#b87856", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "circle",
        transform: { position: [4, 17, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        radius: 2.4,
        innerRadius: 0,
        segments: 24,
        material: { color: "#f2ecdf", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "cable",
        transform: { position: [-12, 24, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        points: [[-2, 0, 0], [0, 1, 0], [2, 0, 0]],
        radius: 0.4,
        cap: "flat",
        radialSegments: 8,
        capSegments: 4,
        material: { color: "#c9805c", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "strap",
        transform: { position: [-4, 24, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        points: [[-2, 0, 0], [0, 1, 0], [2, 0, 0]],
        width: 1.2,
        thickness: 0.2,
        up: [0, 1, 0],
        cap: "flat",
        material: { color: "#b87856", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "frame",
        transform: { position: [4, 24, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        width: 4,
        height: 2.4,
        cornerRadius: 0.6,
        rimWidth: 0.3,
        depth: 0.4,
        cornerSegments: 4,
        material: { color: "#2d3138", roughness: 0.86, metalness: 0 },
      },
      {
        kind: "coil",
        transform: { position: [12, 24, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        radius: 1.5,
        wireRadius: 0.2,
        turns: 2,
        pitch: 0.8,
        segmentsPerTurn: 8,
        radialSegments: 6,
        cap: "flat",
        capSegments: 3,
        handedness: "right",
        material: { color: "#ffcf70", roughness: 0.86, metalness: 0 },
      },
    ],
  },
} as const;

/** 供测试/调试导出（页面 HTML 常量）。 */
export { PAGE_HTML };
