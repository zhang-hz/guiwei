/**
 * 客户端优先渲染（P3）浏览器侧纯协议层：共享帧契约的本地封装、类型守卫、上传回执与渲染端口类型。
 *
 * 职责：把 `@guiwei/shared/schemas/clay-render-client` 的协议契约包装为浏览器可直接使用的纯函数
 * （不依赖 DOM/WebGL/three，可单测），并定义客户端渲染器端口，供 daemon 注入真实 three 渲染实现。
 *
 * 权威设计：docs/progress/clay-client-model-system-design.md §5。
 */
import {
  CLAY_CLIENT_RENDERER_VERSION,
  CLAY_CLIENT_THREE_VERSION,
  CLAY_CLIENT_VIEW_SET_VERSION,
  CLAY_RENDER_CLIENT_VIEWS,
  CLAY_RENDER_VERSION_MANIFEST,
  encodeClayRenderUploadFrame,
  expectedClayViewSize,
  requiredClayViews,
  type ClayRenderClaimTask,
  type ClayRenderClientPurpose,
  type ClayRenderClientVersionReport,
  type ClayRenderClientView,
  type ClayRenderUploadImageMeta,
  type ClayRenderUploadReceipt,
} from '@guiwei/shared/schemas/clay-render-client';

/** 客户端渲染器版本（与服务端期望清单完全一致；随渲染实现升级递增）。 */
export const CLAY_WEB_CLIENT_RENDERER_VERSION = CLAY_CLIENT_RENDERER_VERSION;

/** 客户端版本报告（注册时上报，服务端逐项校验）。 */
export function clientVersionReport(): ClayRenderClientVersionReport {
  return {
    irVersion: CLAY_RENDER_VERSION_MANIFEST.irVersion,
    kitVersion: CLAY_RENDER_VERSION_MANIFEST.kitVersion,
    compilerVersion: CLAY_RENDER_VERSION_MANIFEST.compilerVersion,
    presetVersion: CLAY_RENDER_VERSION_MANIFEST.presetVersion,
    rendererVersion: CLAY_WEB_CLIENT_RENDERER_VERSION,
    threeVersion: CLAY_CLIENT_THREE_VERSION,
    viewSetVersion: CLAY_CLIENT_VIEW_SET_VERSION,
  };
}

/** 服务端期望版本 vs 本客户端版本；返回不一致字段。 */
export function collectVersionMismatches(expected: ClayRenderClientVersionReport): readonly string[] {
  const local = clientVersionReport();
  const mismatches: string[] = [];
  for (const key of ['irVersion', 'kitVersion', 'compilerVersion', 'presetVersion', 'rendererVersion', 'threeVersion', 'viewSetVersion'] as const) {
    if (local[key] !== expected[key]) mismatches.push(key);
  }
  return mismatches;
}

/** 客户端平台标识（浏览器/OS；仅审计与排障）。 */
export function describeClientPlatform(userAgent: string): string {
  const browser = /Edg\//u.test(userAgent)
    ? 'edge'
    : /Chrome\//u.test(userAgent)
      ? 'chromium'
      : /Firefox\//u.test(userAgent)
        ? 'firefox'
        : /Safari\//u.test(userAgent)
          ? 'safari'
          : 'unknown';
  const os = /Windows/u.test(userAgent)
    ? 'win32'
    : /Mac OS X/u.test(userAgent)
      ? 'darwin'
      : /Android/u.test(userAgent)
        ? 'android'
        : /iPhone|iPad/u.test(userAgent)
          ? 'ios'
          : /Linux/u.test(userAgent)
            ? 'linux'
            : 'unknown';
  return `web-${browser}/${os}`;
}

/** 客户端版本与服务端期望不一致（daemon 捕获后一次性刷新页面）。 */
export class ClientRenderVersionMismatchError extends Error {
  /** @param fields 不一致字段。 */
  public constructor(fields: readonly string[]) {
    super(`客户端版本与服务端不一致：${fields.join(',')}`);
    this.name = 'ClientRenderVersionMismatchError';
  }
}

/** 客户端渲染器端口：把领取到的任务 IR 渲染为各视图 WebP 字节。 */
export interface ClayClientRenderer {
  /** 渲染任务要求的全部视图；失败抛 Error（daemon 释放任务并交给服务端兜底）。 */
  render(task: ClayRenderClaimTask): Promise<ReadonlyMap<ClayRenderClientView, RenderedImageView>>;
  /** 释放底层资源（Worker/WebGL 上下文）；缺省 no-op。 */
  dispose?(): void;
}

/** 单视图渲染产物。 */
export interface RenderedImageView {
  readonly view: ClayRenderClientView;
  readonly width: number;
  readonly height: number;
  /** 编码格式（共享渲染输出固定 image/webp）。 */
  readonly mime: 'image/webp';
  readonly sha256: string;
  readonly bytes: Uint8Array;
  /** 单视图渲染+编码耗时（毫秒；诊断/审计用，不参与上传回执哈希）。 */
  readonly renderMs: number;
}

/** 视图集合校验（claim 响应对应任务用途）。 */
export function expectedViewsOf(task: ClayRenderClaimTask): readonly ClayRenderClientView[] {
  if (task.views.length > 0) return task.views;
  return requiredClayViews(task.purpose);
}

/** 校验领取任务（服务端已在 schema 层保证；客户端再按用途/尺寸/IR 形状做防御）。 */
export function assertClaimTaskUsable(task: ClayRenderClaimTask): void {
  const expected = expectedViewsOf(task);
  if (expected.length === 0) throw new Error('领取任务缺少视图列表');
  for (const view of expected) {
    if (!CLAY_RENDER_CLIENT_VIEWS.includes(view)) throw new Error(`领取任务包含未知视图：${view}`);
  }
  if (typeof task.ir !== 'object' || task.ir === null) throw new Error('领取任务缺少 IR');
  const ir = task.ir as Record<string, unknown>;
  if (ir['format'] !== 'guiwei.clay.scene' || ir['version'] !== 2) {
    throw new Error('领取任务 IR 格式不受支持');
  }
  if (!expected.includes('hero')) {
    throw new Error('渲染任务缺少 hero 视图');
  }
  if (task.expectedVersions !== undefined) {
    const mismatches = collectVersionMismatches(task.expectedVersions);
    if (mismatches.length > 0) {
      throw new ClientRenderVersionMismatchError(mismatches);
    }
  }
}

/** 计算 sha256（浏览器 SubtleCrypto，返回小写十六进制）。 */
export async function sha256HexBrowser(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 构造上传回执（图片顺序 = 视图顺序；offset/length 与随后编码的帧一致）。
 *
 * @param input 任务 + 渲染产物（已计算 sha）。
 * @returns 上传回执。
 */
export function buildUploadReceipt(input: {
  readonly task: ClayRenderClaimTask;
  readonly images: readonly RenderedImageView[];
  readonly rendererVersion?: string;
}): ClayRenderUploadReceipt {
  const { task, images } = input;
  const expected = expectedViewsOf(task);
  const ordered = expected.map((view) => {
    const image = images.find((candidate) => candidate.view === view);
    if (image === undefined) throw new Error(`渲染产物缺少视图：${view}`);
    return image;
  });
  let offset = 0;
  const metas: ClayRenderUploadImageMeta[] = ordered.map((image) => {
    const expectedSize = expectedClayViewSize(image.view);
    if (image.width !== expectedSize.width || image.height !== expectedSize.height) {
      throw new Error(`渲染产物尺寸不符：${image.view} ${image.width}×${image.height}`);
    }
    const meta: ClayRenderUploadImageMeta = {
      view: image.view,
      width: image.width,
      height: image.height,
      mime: image.mime,
      sha256: image.sha256,
      offset,
      length: image.bytes.byteLength,
    };
    offset += image.bytes.byteLength;
    return meta;
  });
  return {
    taskId: task.taskId,
    leaseToken: task.leaseToken,
    irHash: task.irHash,
    renderKey: task.renderKey,
    rendererVersion: input.rendererVersion ?? CLAY_WEB_CLIENT_RENDERER_VERSION,
    viewSetVersion: task.viewSetVersion,
    purpose: task.purpose,
    renderMs: ordered.reduce((sum, image) => sum + image.renderMs, 0),
    images: metas,
  };
}

/** 编码上传帧（浏览器 → 服务端 `POST /render-jobs/:id/complete`）。 */
export function encodeUploadFrame(input: {
  readonly task: ClayRenderClaimTask;
  readonly images: readonly RenderedImageView[];
  readonly rendererVersion?: string;
}): Uint8Array {
  const receipt = buildUploadReceipt(input);
  const order = receipt.images.map((meta) => {
    const image = input.images.find((candidate) => candidate.view === meta.view);
    if (image === undefined) throw new Error(`渲染产物缺少视图：${meta.view}`);
    return image.bytes;
  });
  return encodeClayRenderUploadFrame(receipt, order);
}

/** 用途中文标签（进度展示）。 */
export function purposeLabel(purpose: ClayRenderClientPurpose): string {
  return purpose === 'model_render' ? '模型渲染' : '生成技术图';
}
