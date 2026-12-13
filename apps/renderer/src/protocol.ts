/**
 * 渲染服务协议：请求/回执类型 + 二进制帧编解码。
 *
 * 帧格式（`application/octet-stream`，小端）：
 * ```
 * u32 receiptLength | receipt.json (UTF-8) | image0 | image1 | ...
 * ```
 * receipt.images[i] 给出每张 WebP 的 offset/length/sha256/width/height，offset 从 image0 起算。
 */

import { createHash } from "node:crypto";

import type {
  ClayIR,
  ClayOverrides,
  ClayRenderStats,
  ClayViewId,
} from "@guiwei/clay-render";

/** 请求 schema 版本。 */
export const RENDER_SCHEMA_VERSION = 1 as const;

/** 渲染请求。 */
export interface RenderRequest {
  readonly schemaVersion?: number;
  readonly requestId?: string;
  readonly purpose?: "model_render" | "authoring_preview" | "compare_style" | "parity";
  readonly ir: ClayIR;
  readonly irHash?: string;
  readonly overrides?: ClayOverrides;
  readonly views?: readonly ClayViewId[];
  readonly theme?: string;
  readonly mood?: string;
  readonly deadlineMs?: number;
}

/** 单张图片元数据。 */
export interface RenderImageMeta {
  readonly name: string;
  readonly mime: "image/webp";
  readonly width: number;
  readonly height: number;
  readonly offset: number;
  readonly length: number;
  readonly sha256: string;
}

/** 回执。 */
export interface RenderReceipt {
  readonly schemaVersion: typeof RENDER_SCHEMA_VERSION;
  readonly requestId: string;
  readonly irHash: string;
  readonly versions: {
    readonly kitVersion: string;
    readonly irVersion: number;
    readonly presetVersion: string;
    readonly viewSetVersion: string;
    readonly rendererVersion: string;
  };
  readonly platform: string;
  readonly renderMs: number;
  readonly images: readonly RenderImageMeta[];
  readonly stats: ClayRenderStats | null;
}

/** 编码后的响应（frame = 二进制帧；receipt 供日志）。 */
export interface EncodedRenderResult {
  readonly receipt: RenderReceipt;
  readonly frame: Buffer;
}

/** 错误码（映射 HTTP 状态）。 */
export type RendererErrorCode =
  | "RENDER_INVALID_IR"
  | "RENDER_VERSION_MISMATCH"
  | "RENDER_QUEUE_FULL"
  | "RENDER_TIMEOUT"
  | "RENDER_WEBGL_UNAVAILABLE"
  | "RENDER_ASSET_TOO_LARGE"
  | "RENDER_UNAUTHORIZED"
  | "RENDER_UNSUPPORTED_MEDIA_TYPE"
  | "RENDER_INTERNAL";

/** 渲染服务错误。 */
export class RendererError extends Error {
  public readonly status: number;
  public readonly code: RendererErrorCode;
  public readonly retryable: boolean;

  /**
   * @param status HTTP 状态。
   * @param code 错误码。
   * @param message 可读信息。
   * @param retryable 是否可重试。
   */
  public constructor(status: number, code: RendererErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = "RendererError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

/** 计算 sha256（十六进制）。 */
export function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * 编码二进制帧。
 *
 * @param receipt 回执（images 顺序即 buffer 顺序）。
 * @param buffers name → WebP buffer。
 * @returns 可直接写入 HTTP 响应的 Buffer。
 */
export function encodeFrame(
  receipt: Omit<RenderReceipt, "images"> & { readonly images: readonly RenderImageMeta[] },
  buffers: ReadonlyMap<string, Buffer>,
): Buffer {
  const body = JSON.stringify(receipt);
  const bodyBuffer = Buffer.from(body, "utf8");
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(bodyBuffer.byteLength, 0);
  const parts: Buffer[] = [header, bodyBuffer];
  for (const image of receipt.images) {
    const buffer = buffers.get(image.name);
    if (buffer === undefined) {
      throw new Error(`缺少图片 buffer：${image.name}`);
    }
    parts.push(buffer);
  }
  return Buffer.concat(parts);
}

/**
 * 解码二进制帧（测试/客户端调试用）。
 *
 * @param frame encodeFrame 产物。
 * @returns 回执与图片 buffers。
 */
export function decodeFrame(frame: Buffer): {
  readonly receipt: RenderReceipt;
  readonly buffers: ReadonlyMap<string, Buffer>;
} {
  if (frame.byteLength < 4) {
    throw new Error("帧长度不足 4 字节");
  }
  const receiptLength = frame.readUInt32LE(0);
  const receiptEnd = 4 + receiptLength;
  if (receiptEnd > frame.byteLength) {
    throw new Error("帧 receipt 长度越界");
  }
  const receipt = JSON.parse(frame.subarray(4, receiptEnd).toString("utf8")) as RenderReceipt;
  const base = receiptEnd;
  const buffers = new Map<string, Buffer>();
  for (const image of receipt.images) {
    const start = base + image.offset;
    const end = start + image.length;
    if (end > frame.byteLength) {
      throw new Error(`图片 ${image.name} 越界`);
    }
    buffers.set(image.name, Buffer.from(frame.subarray(start, end)));
  }
  return { receipt, buffers };
}

/** 由已编码图片列表构造 receipt.images 元数据（保证 offset 连续）。 */
export function buildImageMetas(
  images: readonly { readonly name: string; readonly buffer: Buffer; readonly width: number; readonly height: number }[],
): RenderImageMeta[] {
  const metas: RenderImageMeta[] = [];
  let offset = 0;
  for (const image of images) {
    metas.push({
      name: image.name,
      mime: "image/webp",
      width: image.width,
      height: image.height,
      offset,
      length: image.buffer.byteLength,
      sha256: sha256Hex(image.buffer),
    });
    offset += image.buffer.byteLength;
  }
  return metas;
}
