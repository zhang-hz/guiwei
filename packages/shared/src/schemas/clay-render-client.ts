/**
 * 客户端优先渲染协议契约（P3）：渲染客户端注册/心跳/领取/完成/释放 + 上传帧编解码。
 *
 * 职责：服务端（API/后端服务）与浏览器客户端共用的唯一机器可读协议源：
 * - 渲染客户端 DTO（注册/心跳/领取/完成/释放）；
 * - 上传二进制帧（`u32 LE receiptLen | receipt JSON | image0 | image1 …`，与 `apps/renderer` 帧约定一致）；
 * - 视图/尺寸/上限等常量与纯校验函数。
 *
 * 约束：只依赖 zod 与标准 URL 编码能力（DataView/TextEncoder），可在 Node 与浏览器同时加载；
 * 协议语义变更必须同步 `docs/progress/clay-client-model-system-design.md` §5。
 */

import { z } from 'zod';

import '../zod-config.js';

/** 协议版本（租约/帧语义变更时递增）。 */
export const CLAY_RENDER_CLIENT_PROTOCOL_VERSION = 1 as const;

/** 客户端可渲染的六个视图（hero/thumb 由服务端在 hero 请求时要求客户端同时产出）。 */
export const CLAY_RENDER_CLIENT_VIEWS = ['hero', 'thumb', 'front', 'right', 'back', 'left'] as const;
/** 客户端视图类型。 */
export const ClayRenderClientView = z.enum(CLAY_RENDER_CLIENT_VIEWS);
/** 客户端视图类型（TS）。 */
export type ClayRenderClientView = z.infer<typeof ClayRenderClientView>;

/** authoring 技术四视角（不含 hero/thumb；用于派生缩略图等非任务视图）。 */
export const CLAY_RENDER_CLIENT_TECHNICAL_VIEWS = ['front', 'right', 'back', 'left'] as const;

/** authoring 自检/最终五视图（hero + 四技术视角；与 `clay.render` 固定视图契约一致）。 */
export const CLAY_RENDER_CLIENT_AUTHORING_VIEWS = ['hero', 'front', 'right', 'back', 'left'] as const;

/** 客户端视图集版本（与 `@guiwei/clay-render` 的 `CLAY_VIEW_SET_VERSION` 对齐）。 */
export const CLAY_CLIENT_VIEW_SET_VERSION = 'viewset/3';

/** 客户端渲染器版本（注册/上传回执校验；客户端与服务端必须完全一致）。 */
export const CLAY_CLIENT_RENDERER_VERSION = 'clay-client/web-3+three/0.187.0';

/** 客户端 three 版本（与 `apps/web`/`@guiwei/clay-render` 依赖一致）。 */
export const CLAY_CLIENT_THREE_VERSION = '0.187.0';

/** 版本清单：服务端暴露期望版本，客户端注册时逐项校验；不一致必须刷新页面。 */
export const CLAY_RENDER_VERSION_MANIFEST = Object.freeze({
  irVersion: 2,
  kitVersion: 'clay-kit/3',
  compilerVersion: 'clay-compiler/2',
  presetVersion: 'clay-preset/1',
  viewSetVersion: CLAY_CLIENT_VIEW_SET_VERSION,
  rendererVersion: CLAY_CLIENT_RENDERER_VERSION,
  threeVersion: CLAY_CLIENT_THREE_VERSION,
});

/** 渲染任务用途。 */
export const ClayRenderClientPurpose = z.enum(['model_render', 'authoring_preview']);
/** 渲染任务用途（TS）。 */
export type ClayRenderClientPurpose = z.infer<typeof ClayRenderClientPurpose>;

/** 任务状态机取值（租约协调器持有）。 */
export const CLAY_RENDER_TASK_STATES = [
  'queued',
  'claimed',
  'validated',
  'expired',
  'server_fallback',
  'failed',
  'canceled',
] as const;
/** 任务状态。 */
export const ClayRenderTaskState = z.enum(CLAY_RENDER_TASK_STATES);
/** 任务状态（TS）。 */
export type ClayRenderTaskState = z.infer<typeof ClayRenderTaskState>;

/** 上传帧上限（6 张 WebP + 回执，留足余量；服务端 bodyLimit 同值）。 */
export const CLAY_RENDER_CLIENT_MAX_FRAME_BYTES = 16 * 1024 * 1024;
/** 单张图片上限（WebP 1024² q90 约 200KB 量级；1MB 足够但不信任客户端声明）。 */
export const CLAY_RENDER_CLIENT_MAX_IMAGE_BYTES = 1024 * 1024;

/** 视图 → 期望输出尺寸（像素）。 */
export function expectedClayViewSize(view: ClayRenderClientView): { readonly width: number; readonly height: number } {
  return view === 'thumb' ? { width: 512, height: 512 } : { width: 1024, height: 1024 };
}

/**
 * 某用途要求的视图集合。
 *
 * - `model_render`：hero+thumb+四技术视角（6 图；thumb 由客户端从 hero 派生）；
 * - `authoring_preview`：hero+四技术视角（5 图，与 `clay.render` 固定五视图一致）。
 *
 * 任务行自身保存 views 时以任务行为准；本函数只用于创建默认任务与防御性回退。
 */
export function requiredClayViews(purpose: ClayRenderClientPurpose): readonly ClayRenderClientView[] {
  return purpose === 'model_render' ? CLAY_RENDER_CLIENT_VIEWS : CLAY_RENDER_CLIENT_AUTHORING_VIEWS;
}

/** 十六进制 sha256。 */
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/u, '必须是 64 位小写十六进制 sha256');
/** UUID。 */
const Uuid = z.string().uuid();

/** 客户端版本报告（注册时上报；服务端与期望清单逐项比对）。 */
export const ClayRenderClientVersionReport = z.strictObject({
  irVersion: z.number().int().min(1),
  kitVersion: z.string().trim().min(1).max(40),
  compilerVersion: z.string().trim().min(1).max(60),
  presetVersion: z.string().trim().min(1).max(60),
  rendererVersion: z.string().trim().min(1).max(120),
  threeVersion: z.string().trim().min(1).max(40),
  viewSetVersion: z.string().trim().min(1).max(40),
});
/** 客户端版本报告（TS）。 */
export type ClayRenderClientVersionReport = z.infer<typeof ClayRenderClientVersionReport>;

/** 服务端版本清单响应（客户端注册前拉取/比对）。 */
export const ClayRenderVersionManifestResponse = z.strictObject({
  protocolVersion: z.literal(CLAY_RENDER_CLIENT_PROTOCOL_VERSION),
  expected: ClayRenderClientVersionReport,
  /** 期望的客户端渲染器版本（重复字段便于客户端仅比较一个值）。 */
  clientRendererVersion: z.string().trim().min(1).max(120),
  /** 服务端时间（epoch ms）。 */
  serverTimeMs: z.number().int().nonnegative(),
});
/** 服务端版本清单响应（TS）。 */
export type ClayRenderVersionManifestResponse = z.infer<typeof ClayRenderVersionManifestResponse>;

/** 客户端注册请求。 */
export const ClayRenderClientRegisterRequest = z.strictObject({
  /** 客户端稳定键（同一浏览器/设备生成；服务端按 family+user+key 幂等复用）。 */
  clientKey: z.string().trim().min(8).max(64),
  /** 客户端渲染器版本（`clay-client/…`，进产物 meta，不与服务端 rendererVersion 混用）。 */
  rendererVersion: z.string().trim().min(1).max(120),
  /** 平台标识（如 `web-chromium/win32`）。 */
  platform: z.string().trim().min(1).max(40),
  /** 并发租约上限（1–4；服务端单客户端仍串行）。 */
  maxConcurrent: z.number().int().min(1).max(4),
  /** 是否具备 WebGL 能力（false 时服务端不派发任务）。 */
  webgl: z.boolean(),
  /** WebGL2 是否可用（服务端只向 WebGL2 客户端派发）。 */
  webgl2: z.boolean().optional(),
  /** 支持视图（缺省=全部）。 */
  views: z.array(ClayRenderClientView).min(1).max(CLAY_RENDER_CLIENT_VIEWS.length).optional(),
  /** 客户端版本报告（缺失时服务端按 rendererVersion 前缀校验，仅为兼容旧客户端）。 */
  versions: ClayRenderClientVersionReport.optional(),
  /** 页面是否前台可见。 */
  visible: z.boolean().optional(),
});
/** 客户端注册请求（TS）。 */
export type ClayRenderClientRegisterRequest = z.infer<typeof ClayRenderClientRegisterRequest>;

/** 客户端注册响应。 */
export const ClayRenderClientRegisterResponse = z.strictObject({
  clientId: Uuid,
  heartbeatTtlMs: z.number().int().positive(),
  leaseTtlMs: z.number().int().positive(),
  /** 灰度开关：false 时客户端应停止领取（已在途任务可完成/释放）。 */
  clientRenderEnabled: z.boolean(),
  /** 服务端时间（客户端据此校正 deadline）。 */
  serverTimeMs: z.number().int().nonnegative(),
  /** 版本不一致：客户端必须一次性刷新页面（`location.reload()`）。 */
  needReload: z.boolean().optional(),
  /** 版本不一致的字段（诊断；不暴露内部实现）。 */
  versionMismatch: z.array(z.string().min(1).max(40)).optional(),
});
/** 客户端注册响应（TS）。 */
export type ClayRenderClientRegisterResponse = z.infer<typeof ClayRenderClientRegisterResponse>;

/** 心跳请求。 */
export const ClayRenderHeartbeatRequest = z.strictObject({
  state: z.enum(['idle', 'busy']).optional(),
  currentTaskId: Uuid.optional(),
  /** 页面是否前台可见（后台页面不领取新任务）。 */
  visible: z.boolean().optional(),
});
/** 心跳请求（TS）。 */
export type ClayRenderHeartbeatRequest = z.infer<typeof ClayRenderHeartbeatRequest>;

/** 心跳响应。 */
export const ClayRenderHeartbeatResponse = z.strictObject({
  serverTimeMs: z.number().int().nonnegative(),
  leaseTtlMs: z.number().int().positive(),
  clientRenderEnabled: z.boolean(),
  /** 服务端要求立即下线（灰度关闭/租约冲突）：客户端停止领取并释放任务。 */
  revoke: z.boolean(),
  /** 版本不一致：客户端必须一次性刷新页面。 */
  needReload: z.boolean().optional(),
  /** 已被服务端取消/兜底的任务 id：客户端停止渲染并确认取消。 */
  canceledTaskIds: z.array(Uuid).optional(),
});
/** 心跳响应（TS）。 */
export type ClayRenderHeartbeatResponse = z.infer<typeof ClayRenderHeartbeatResponse>;

/** 领取请求。 */
export const ClayRenderClaimRequest = z.strictObject({
  purpose: ClayRenderClientPurpose.optional(),
});
/** 领取请求（TS）。 */
export type ClayRenderClaimRequest = z.infer<typeof ClayRenderClaimRequest>;

/** 领取到的任务（IR 随任务下发；客户端只渲染、不执行任意脚本）。 */
export const ClayRenderClaimTask = z.strictObject({
  taskId: Uuid,
  purpose: ClayRenderClientPurpose,
  modelId: Uuid,
  /** 模型 revision；authoring 自检任务在 revision 落库前创建时为 null。 */
  revision: z.number().int().min(1).nullable(),
  /** 渲染内容键（model_render 必有；authoring 可为 null）。 */
  renderKey: Sha256Hex.nullable(),
  irHash: Sha256Hex,
  viewSetVersion: z.string().trim().min(1).max(40),
  /** 本次任务需产出的视图（客户端必须全部产出）。 */
  views: z.array(ClayRenderClientView).min(1),
  /** 任务种类：作者自检 / 最终五视图 / 预览。 */
  kind: z.enum(['author-check', 'final-five', 'preview']).optional(),
  /** 服务端期望版本（客户端必须逐项一致，否则刷新页面）。 */
  expectedVersions: ClayRenderClientVersionReport.optional(),
  /** Clay IR（未规范化前的运行面 JSON；客户端按 `@guiwei/clay-kit` 语义消费）。 */
  ir: z.unknown(),
  /** 租约令牌（完成/释放校验；不可跨任务复用）。 */
  leaseToken: z.string().min(16).max(96),
  /** 任务截止时间（服务端 epoch ms；超时后服务端不再接受上传并转兜底）。 */
  deadlineAtMs: z.number().int().nonnegative(),
  serverTimeMs: z.number().int().nonnegative(),
});
/** 领取任务（TS）。 */
export type ClayRenderClaimTask = z.infer<typeof ClayRenderClaimTask>;

/** 领取响应（无任务时 task=null）。 */
export const ClayRenderClaimResponse = z.strictObject({
  task: ClayRenderClaimTask.nullable(),
  serverTimeMs: z.number().int().nonnegative(),
});
/** 领取响应（TS）。 */
export type ClayRenderClaimResponse = z.infer<typeof ClayRenderClaimResponse>;

/** 释放请求。 */
export const ClayRenderReleaseRequest = z.strictObject({
  leaseToken: z.string().min(16).max(96),
  reason: z.enum(['background', 'unload', 'shutdown', 'render_error']).optional(),
});
/** 释放请求（TS）。 */
export type ClayRenderReleaseRequest = z.infer<typeof ClayRenderReleaseRequest>;

/** 上传帧回执中的单图元数据（offset 相对图片区起点）。 */
export const ClayRenderUploadImageMeta = z.strictObject({
  view: ClayRenderClientView,
  width: z.number().int().positive().max(4096),
  height: z.number().int().positive().max(4096),
  mime: z.literal('image/webp'),
  sha256: Sha256Hex,
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive().max(CLAY_RENDER_CLIENT_MAX_IMAGE_BYTES),
});
/** 上传帧单图元数据（TS）。 */
export type ClayRenderUploadImageMeta = z.infer<typeof ClayRenderUploadImageMeta>;

/** 上传帧回执（客户端自报；服务端逐项验证，不信任声明）。 */
export const ClayRenderUploadReceipt = z.strictObject({
  taskId: Uuid,
  leaseToken: z.string().min(16).max(96),
  irHash: Sha256Hex,
  renderKey: Sha256Hex.nullable(),
  rendererVersion: z.string().trim().min(1).max(120),
  viewSetVersion: z.string().trim().min(1).max(40),
  purpose: ClayRenderClientPurpose,
  /** 客户端渲染+编码耗时（毫秒；审计/指标，不参与内容哈希）。 */
  renderMs: z.number().int().nonnegative().optional(),
  images: z.array(ClayRenderUploadImageMeta).min(1).max(CLAY_RENDER_CLIENT_VIEWS.length),
});
/** 上传帧回执（TS）。 */
export type ClayRenderUploadReceipt = z.infer<typeof ClayRenderUploadReceipt>;

/** 完成响应（幂等：重复上传返回同一结果）。 */
export const ClayRenderCompleteResponse = z.strictObject({
  taskId: Uuid,
  state: ClayRenderTaskState,
  /** 资产（按 views 顺序；fileId 为媒体文件 id）。 */
  images: z.array(
    z.strictObject({
      view: ClayRenderClientView,
      fileId: Uuid,
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      sha256: Sha256Hex,
    }),
  ),
  /** 是否幂等重放（未重新落盘）。 */
  replayed: z.boolean(),
});
/** 完成响应（TS）。 */
export type ClayRenderCompleteResponse = z.infer<typeof ClayRenderCompleteResponse>;

/** 任务等待结果（worker 侧轮询/客户端无关）。 */
export const ClayRenderTaskResult = z.strictObject({
  taskId: Uuid,
  state: ClayRenderTaskState,
  images: z
    .array(
      z.strictObject({
        view: ClayRenderClientView,
        fileId: Uuid,
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        sha256: Sha256Hex,
      }),
    )
    .optional(),
  error: z
    .strictObject({ code: z.string().max(80), message: z.string().max(300) })
    .nullable()
    .optional(),
  /** 实际渲染来源（客户端优先；服务端兜底）。 */
  renderedBy: z.enum(['client', 'server']).optional(),
  /** 客户端渲染器版本（来自 complete 回执并写入结果 manifest；服务端兜底或无结果时缺省）。 */
  rendererVersion: z.string().trim().min(1).max(120).optional(),
  /** 客户端视图集版本（来自 complete 回执并写入结果 manifest；服务端兜底或无结果时缺省）。 */
  viewSetVersion: z.string().trim().min(1).max(40).optional(),
  /** 渲染耗时（客户端回执/服务端回执；毫秒）。 */
  renderMs: z.number().int().nonnegative().optional(),
  /** 服务端兜底原因（renderedBy=server 时）。 */
  fallbackReason: z.string().max(120).nullable().optional(),
  updatedAtMs: z.number().int().nonnegative(),
});
/** 任务等待结果（TS）。 */
export type ClayRenderTaskResult = z.infer<typeof ClayRenderTaskResult>;

/** 灰度配置响应（客户端轮询/启动时读取）。 */
export const ClayRenderClientConfigResponse = z.strictObject({
  protocolVersion: z.literal(CLAY_RENDER_CLIENT_PROTOCOL_VERSION),
  clientRenderEnabled: z.boolean(),
  heartbeatTtlMs: z.number().int().positive(),
  leaseTtlMs: z.number().int().positive(),
  maxFrameBytes: z.number().int().positive(),
  views: z.array(ClayRenderClientView),
});
/** 灰度配置响应（TS）。 */
export type ClayRenderClientConfigResponse = z.infer<typeof ClayRenderClientConfigResponse>;

// ---------------------------------------------------------------------------
// 上传帧编解码（与 apps/renderer 同构：u32 LE receiptLen | receipt JSON | images）
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * 编码客户端上传帧。
 *
 * @param receipt 回执（图片顺序必须与 buffers 一致）。
 * @param buffers 已编码 WebP 字节（顺序与 receipt.images 对应）。
 * @returns 可直接作为 `application/octet-stream` 请求体发送的字节。
 * @throws Error 回执非法/图片数量不一致/超出帧上限。
 */
export function encodeClayRenderUploadFrame(
  receipt: ClayRenderUploadReceipt,
  buffers: readonly Uint8Array[],
): Uint8Array {
  if (receipt.images.length !== buffers.length) {
    throw new Error('上传帧图片数量与回执不一致');
  }
  const receiptJson = encoder.encode(JSON.stringify(receipt));
  let payloadBytes = 0;
  for (const buffer of buffers) payloadBytes += buffer.byteLength;
  const total = 4 + receiptJson.byteLength + payloadBytes;
  if (total > CLAY_RENDER_CLIENT_MAX_FRAME_BYTES) {
    throw new Error(`上传帧 ${total}B 超过上限 ${CLAY_RENDER_CLIENT_MAX_FRAME_BYTES}B`);
  }
  const frame = new Uint8Array(total);
  new DataView(frame.buffer).setUint32(0, receiptJson.byteLength, true);
  frame.set(receiptJson, 4);
  let offset = 4 + receiptJson.byteLength;
  for (const buffer of buffers) {
    frame.set(buffer, offset);
    offset += buffer.byteLength;
  }
  return frame;
}

/** 解码结果。 */
export interface DecodedClayRenderUploadFrame {
  /** 已通过 schema 校验的回执。 */
  readonly receipt: ClayRenderUploadReceipt;
  /** 图片字节（已按 offset/length 切出；sha256/尺寸由服务端再校验）。 */
  readonly buffers: readonly Uint8Array[];
}

/**
 * 解码客户端上传帧（服务端调用；失败抛 Error，由 API 映射 422）。
 *
 * @param frame 请求体字节。
 * @returns 回执与图片字节。
 * @throws Error 帧长度/回执 JSON/边界非法。
 */
export function decodeClayRenderUploadFrame(frame: Uint8Array): DecodedClayRenderUploadFrame {
  if (frame.byteLength < 4) {
    throw new Error('上传帧长度不足 4 字节');
  }
  const receiptLength = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0, true);
  if (receiptLength === 0 || receiptLength > 256 * 1024) {
    throw new Error('上传帧回执长度非法');
  }
  const receiptEnd = 4 + receiptLength;
  if (receiptEnd > frame.byteLength) {
    throw new Error('上传帧回执长度越界');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(frame.subarray(4, receiptEnd)));
  } catch {
    throw new Error('上传帧回执 JSON 解析失败');
  }
  const receipt = ClayRenderUploadReceipt.parse(parsed);
  const imageArea = frame.byteLength - receiptEnd;
  const buffers: Uint8Array[] = [];
  let previousEnd = 0;
  for (const image of [...receipt.images].sort((left, right) => left.offset - right.offset)) {
    if (image.offset < previousEnd) throw new Error('上传帧图片区间重叠');
    if (image.offset + image.length > imageArea) throw new Error(`图片 ${image.view} 越界`);
    previousEnd = image.offset + image.length;
    buffers.push(frame.subarray(receiptEnd + image.offset, receiptEnd + image.offset + image.length));
  }
  // 保持与 receipt.images 顺序一致返回。
  const byView = new Map<string, Uint8Array>();
  for (const [index, image] of [...receipt.images].sort((a, b) => a.offset - b.offset).entries()) {
    byView.set(image.view, buffers[index] as Uint8Array);
  }
  return {
    receipt,
    buffers: receipt.images.map((image) => {
      const buffer = byView.get(image.view);
      if (buffer === undefined) throw new Error(`上传帧缺少图片：${image.view}`);
      return buffer;
    }),
  };
}
