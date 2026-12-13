/**
 * 渲染服务的输入预算、页面网络白名单与输出校验。
 *
 * 职责：在进入 Playwright 之前拒绝超预算/超深/超长请求；把页面运行时的网络访问限制为
 * 仅 `data:`/`blob:`/`about:` 本地资源；对返回的 WebP 帧做类型、尺寸、体积、哈希与
 * 区间一致性校验；为内部错误提供稳定、不含路径/堆栈的对外信息。
 *
 * 边界：不负责鉴权、HTTP 解析、渲染调度或媒体落盘；不读取宿主文件、不发起网络请求；
 * 不改变 clay-render 的 schema 语义，只在 schema 校验前增加资源边界。
 *
 * 依赖方向：只依赖 Node 内置模块与 `@guiwei/clay-render` 的只读常量；不依赖 service/main，
 * 避免形成反向依赖。
 *
 * 关键不变量：
 * - 页面只能访问 data/blob/about 本地资源，任何 http(s)/file/ws 请求都被中止；
 * - 单次请求的节点数、深度、字符串长度、视角数与 deadline 都有上界；
 * - 输出图片必须在白名单内、尺寸固定、体积受限、sha256 与回执一致，且帧总字节不超过
 *   客户端上传预算；任何一项不满足都拒绝返回。
 */

import { createHash } from "node:crypto";

import { CLAY_HERO_OUTPUT, CLAY_VIEW_ORDER } from "@guiwei/clay-render";

import type { RenderImageMeta } from "./protocol.js";

/** 请求体上限（IR ≤256KB + 覆盖参数，留余量）。 */
export const RENDER_MAX_BODY_BYTES = 512 * 1024;

/** 单帧输出总字节上限（与客户端上传预算一致）。 */
export const RENDER_MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** 单张输出图片字节上限。 */
export const RENDER_MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** 单张 technical 图片字节上限（hero 允许更大）。 */
export const RENDER_MAX_TECHNICAL_BYTES = 2 * 1024 * 1024;

/** 允许的输出图片数（5 视角 + hero 派生 thumb）。 */
export const RENDER_MAX_OUTPUT_IMAGES = CLAY_VIEW_ORDER.length + 1;

/** 输入预算。 */
export const RENDER_INPUT_LIMITS = Object.freeze({
  /** IR/覆盖参数的 JSON 节点总数上限。 */
  maxNodes: 100_000,
  /** JSON 嵌套深度上限（防止递归 schema 校验栈溢出）。 */
  maxDepth: 64,
  /** 单个数组长度上限。 */
  maxArrayLength: 10_000,
  /** 单个字符串长度上限。 */
  maxStringLength: 8_192,
  /** 请求视角数上限。 */
  maxViews: CLAY_VIEW_ORDER.length,
  /** 单次 deadline 下限（毫秒）。 */
  minDeadlineMs: 1_000,
  /** 单次 deadline 上限（毫秒）；最终还会被服务配置收紧。 */
  maxDeadlineMs: 300_000,
});

/** 输入预算错误；由服务映射为 400 `RENDER_INVALID_IR`。 */
export class RenderInputBudgetError extends Error {
  /**
   * @param message 稳定、可安全返回给内部调用方的说明（不含用户内容）。
   */
  public constructor(message: string) {
    super(message);
    this.name = "RenderInputBudgetError";
  }
}

/** 计算 sha256（与协议层一致，避免跨模块依赖）。 */
function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * 校验请求的节点数、深度、字符串与数组长度预算。
 *
 * @param input 已 JSON.parse 的请求体（未信任）。
 * @throws {RenderInputBudgetError} 结构不是对象或任一项超出预算。
 */
export function assertRenderInputBudget(input: unknown): void {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new RenderInputBudgetError("请求体必须是对象");
  }
  let nodes = 0;
  const stack: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop() as { value: unknown; depth: number };
    nodes += 1;
    if (nodes > RENDER_INPUT_LIMITS.maxNodes) {
      throw new RenderInputBudgetError("请求节点数超过上限");
    }
    if (current.depth > RENDER_INPUT_LIMITS.maxDepth) {
      throw new RenderInputBudgetError("请求嵌套深度超过上限");
    }
    if (typeof current.value === "string") {
      if (current.value.length > RENDER_INPUT_LIMITS.maxStringLength) {
        throw new RenderInputBudgetError("请求字符串长度超过上限");
      }
      continue;
    }
    if (Array.isArray(current.value)) {
      if (current.value.length > RENDER_INPUT_LIMITS.maxArrayLength) {
        throw new RenderInputBudgetError("请求数组长度超过上限");
      }
      for (const entry of current.value) {
        stack.push({ value: entry, depth: current.depth + 1 });
      }
      continue;
    }
    if (current.value !== null && typeof current.value === "object") {
      for (const entry of Object.values(current.value as Record<string, unknown>)) {
        stack.push({ value: entry, depth: current.depth + 1 });
      }
    }
  }
}

/**
 * 把请求 deadline 收紧到服务配置上限。
 *
 * @param requested 客户端给出的 deadline（毫秒）；非法值按上限处理。
 * @param configuredMax 服务配置的单次上限（毫秒）。
 * @returns `[minDeadlineMs, min(configuredMax, maxDeadlineMs)]` 区间内的整数。
 */
export function clampRenderDeadline(requested: unknown, configuredMax: number): number {
  const upper = Math.max(
    RENDER_INPUT_LIMITS.minDeadlineMs,
    Math.min(configuredMax, RENDER_INPUT_LIMITS.maxDeadlineMs),
  );
  if (typeof requested !== "number" || !Number.isInteger(requested)) return upper;
  return Math.max(RENDER_INPUT_LIMITS.minDeadlineMs, Math.min(requested, upper));
}

/**
 * 判断页面运行时请求是否只访问本地资源。
 *
 * 允许 `data:`、`blob:` 与 `about:blank`/`about:srcdoc`；其余协议（含 http/https、
 * file、ws/wss、javascript）一律拒绝。相对/非法 URL 也拒绝。
 *
 * @param raw 请求 URL。
 * @returns 允许继续请求时返回 true。
 */
export function isAllowedRuntimeUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") return true;
  if (url.protocol === "about:") {
    return url.pathname === "blank" || url.pathname === "srcdoc";
  }
  return false;
}

/** 输出图片白名单与固定尺寸。 */
const OUTPUT_IMAGE_SIZES: Readonly<Record<string, { readonly width: number; readonly height: number }>> = Object.freeze({
  hero: { width: CLAY_HERO_OUTPUT.heroSize, height: CLAY_HERO_OUTPUT.heroSize },
  thumb: { width: CLAY_HERO_OUTPUT.thumbSize, height: CLAY_HERO_OUTPUT.thumbSize },
  ...Object.fromEntries(
    CLAY_VIEW_ORDER.filter((view) => view !== "hero").map((view) => [
      view,
      { width: CLAY_HERO_OUTPUT.heroSize, height: CLAY_HERO_OUTPUT.heroSize },
    ]),
  ),
});

/**
 * 判断 Buffer 是否是 WebP 容器（RIFF....WEBP）。
 *
 * @param buffer 编码后的图片字节。
 * @returns 具备 WebP 头时为 true。
 */
export function isWebpBuffer(buffer: Buffer): boolean {
  return (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

/**
 * 校验编码后的输出图片与二进制帧。
 *
 * @param images 回执中的图片元数据（顺序即缓冲区顺序）。
 * @param buffers name → WebP 字节。
 * @param frame 最终响应帧。
 * @throws {RenderInputBudgetError} 名称/数量/尺寸/类型/体积/哈希/帧边界任一不符合。
 */
export function assertRenderOutput(
  images: readonly RenderImageMeta[],
  buffers: ReadonlyMap<string, Buffer>,
  frame: Buffer,
): void {
  if (images.length === 0 || images.length > RENDER_MAX_OUTPUT_IMAGES) {
    throw new RenderInputBudgetError("输出图片数量不在允许范围");
  }
  if (frame.byteLength > RENDER_MAX_FRAME_BYTES) {
    throw new RenderInputBudgetError("输出帧超过总字节上限");
  }
  const seen = new Set<string>();
  let total = 0;
  for (const meta of images) {
    if (seen.has(meta.name)) throw new RenderInputBudgetError(`输出图片重复：${meta.name}`);
    seen.add(meta.name);
    const expected = OUTPUT_IMAGE_SIZES[meta.name];
    if (expected === undefined) throw new RenderInputBudgetError(`输出图片名不在白名单：${meta.name}`);
    if (meta.mime !== "image/webp") throw new RenderInputBudgetError(`输出 MIME 非法：${meta.name}`);
    if (meta.width !== expected.width || meta.height !== expected.height) {
      throw new RenderInputBudgetError(`输出尺寸不符：${meta.name}`);
    }
    const buffer = buffers.get(meta.name);
    if (buffer === undefined) throw new RenderInputBudgetError(`缺少输出字节：${meta.name}`);
    const maxBytes = meta.name === "hero" ? RENDER_MAX_IMAGE_BYTES : RENDER_MAX_TECHNICAL_BYTES;
    const allowedBytes = meta.name === "thumb" ? Math.min(maxBytes, CLAY_HERO_OUTPUT.thumbMaxBytes) : maxBytes;
    if (buffer.byteLength === 0 || buffer.byteLength > allowedBytes) {
      throw new RenderInputBudgetError(`输出图片体积超限：${meta.name}`);
    }
    if (!isWebpBuffer(buffer)) throw new RenderInputBudgetError(`输出图片不是 WebP：${meta.name}`);
    if (buffer.byteLength !== meta.length) throw new RenderInputBudgetError(`输出长度不一致：${meta.name}`);
    if (sha256Hex(buffer) !== meta.sha256) throw new RenderInputBudgetError(`输出哈希不一致：${meta.name}`);
    if (meta.offset < 0 || meta.offset + meta.length > frame.byteLength) {
      throw new RenderInputBudgetError(`输出区间越界：${meta.name}`);
    }
    total += buffer.byteLength;
  }
  if (total > RENDER_MAX_FRAME_BYTES) throw new RenderInputBudgetError("输出图片总字节超过上限");
}

/** 对外安全的内部错误文本；不包含路径、堆栈或供应商原文。 */
export const RENDER_INTERNAL_MESSAGE = "渲染服务内部错误，请稍后重试";
