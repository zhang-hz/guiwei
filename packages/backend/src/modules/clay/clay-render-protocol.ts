/**
 * Clay 渲染服务协议契约（backend 侧）：类型/常量、错误、canonical 哈希、帧解码、配置解析。
 *
 * 职责：把「与 `apps/renderer` 的线协议」和「02 章 §6.2 哈希公式」收敛为可单测的纯函数，
 * 供 `render-client.ts`（HTTP 客户端）与上层 render 任务消费。
 *
 * 约束：
 * - 不依赖 clay-kit/clay-render（backend 当前无该依赖；canonicalJson 为等价最小实现，规则见 02 章 §6.1）；
 * - 只读 env（`readClayRenderClientConfig` 不写 `process.env`）；
 * - 协议错误统一为 {@link ClayRenderClientError}（`RENDER_PROTOCOL_INVALID` 等），不泄露上游 HTML/堆栈。
 *
 * 权威文档：`apps/renderer/src/protocol.ts`、`implementation/04-render-and-client.md` §5.2、
 * `implementation/02-data-and-api.md` §6。
 */
import { createHash } from 'node:crypto';

/** 渲染请求 schema 版本（与渲染服务对齐）。 */
export const CLAY_RENDER_SCHEMA_VERSION = 1 as const;

/** 帧协议最大回执 JSON 字节（防恶意 u32 长度撑爆内存）。 */
export const CLAY_RENDER_MAX_RECEIPT_BYTES = 256 * 1024;

/** 单次渲染响应的最大图片数（hero+thumb+4 视角，留成长余量）。 */
export const CLAY_RENDER_MAX_IMAGES = 12;

/** 单张渲染图片字节上限；防止服务端返回异常大对象拖垮 Worker 内存。 */
export const CLAY_RENDER_MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** 单次渲染响应图片总字节上限；与客户端上传帧预算一致。 */
export const CLAY_RENDER_MAX_TOTAL_IMAGE_BYTES = 16 * 1024 * 1024;

/** 默认重试次数（总尝试 = 1 + 2）。 */
export const CLAY_RENDER_MAX_RETRIES = 2;

/** 渲染视角（`thumb` 由服务端由 hero 派生，不随请求传入）。 */
export type ClayRenderViewId = 'hero' | 'front' | 'right' | 'back' | 'left';

/** 已知视角集合（协议默认视图集；hero 存在时服务端附带 thumb）。 */
export const CLAY_RENDER_VIEW_IDS: readonly ClayRenderViewId[] = ['hero', 'front', 'right', 'back', 'left'];

/** 渲染用途（透传；影响服务端队列/统计口径）。 */
export type ClayRenderPurpose = 'model_render' | 'authoring_preview' | 'compare_style' | 'parity';

/** 渲染服务错误码（与渲染服务 `RendererErrorCode` 对齐）。 */
export type RendererErrorCode =
  | 'RENDER_INVALID_IR'
  | 'RENDER_VERSION_MISMATCH'
  | 'RENDER_QUEUE_FULL'
  | 'RENDER_TIMEOUT'
  | 'RENDER_WEBGL_UNAVAILABLE'
  | 'RENDER_ASSET_TOO_LARGE'
  | 'RENDER_UNAUTHORIZED'
  | 'RENDER_UNSUPPORTED_MEDIA_TYPE'
  | 'RENDER_INTERNAL';

/** 客户端侧错误码（服务端码 + 传输/协议/配置层）。 */
export type ClayRenderClientErrorCode =
  | RendererErrorCode
  | 'RENDER_NETWORK'
  | 'RENDER_PROTOCOL_INVALID'
  | 'RENDER_DEADLINE_EXCEEDED'
  | 'RENDER_CANCELED'
  | 'RENDER_CONFIG_INVALID';

/** 服务端错误码集合（用于把任意字符串收敛为已知码）。 */
const RENDERER_ERROR_CODES: ReadonlySet<string> = new Set<RendererErrorCode>([
  'RENDER_INVALID_IR',
  'RENDER_VERSION_MISMATCH',
  'RENDER_QUEUE_FULL',
  'RENDER_TIMEOUT',
  'RENDER_WEBGL_UNAVAILABLE',
  'RENDER_ASSET_TOO_LARGE',
  'RENDER_UNAUTHORIZED',
  'RENDER_UNSUPPORTED_MEDIA_TYPE',
  'RENDER_INTERNAL',
]);

/** IR 渲染消费最小类型（后端不依赖 clay-kit/clay-render；结构由数据章契约保证）。 */
export interface ClayIrLike {
  readonly format: string;
  readonly version: number;
  readonly kitVersion: string;
  readonly units: string;
  readonly palette: Readonly<Record<string, string>>;
  readonly root: unknown;
}

/** 覆盖参数（物品颜色/缩放/朝向；与服务端 `ClayOverrides` 对齐）。 */
export interface ClayRenderOverrides {
  readonly primaryColor?: string;
  readonly scale?: number;
  readonly rotationY?: number;
}

/** 渲染服务配置（只读）。 */
export interface ClayRenderClientConfig {
  /** 渲染服务基址（无尾斜杠；可含反代路径前缀）。 */
  readonly baseUrl: string;
  /** Bearer token；null 表示服务端未开启鉴权（仅开发）。 */
  readonly token: string | null;
  /** 单次 HTTP 尝试超时（毫秒）。 */
  readonly timeoutMs: number;
  /** 客户端并发上限（保护渲染服务串行队列）。 */
  readonly concurrency: number;
}

/** 回执中的版本向量。 */
export interface ClayRenderVersions {
  readonly kitVersion: string;
  readonly irVersion: number;
  readonly presetVersion: string;
  readonly viewSetVersion: string;
  readonly rendererVersion: string;
}

/** 回执中的单图元数据（offset/length 相对于图片区起点）。 */
export interface ClayRenderImageMeta {
  readonly name: string;
  readonly mime: 'image/webp';
  readonly width: number;
  readonly height: number;
  readonly offset: number;
  readonly length: number;
  readonly sha256: string;
}

/** 渲染回执。 */
export interface ClayRenderReceipt {
  readonly schemaVersion: number;
  readonly requestId: string;
  readonly irHash: string;
  readonly versions: ClayRenderVersions;
  readonly platform: string;
  readonly renderMs: number;
  readonly images: readonly ClayRenderImageMeta[];
  readonly stats: Readonly<Record<string, unknown>> | null;
}

/** 解码后的单图（buffer 已按 offset/length 切出并校验 sha256）。 */
export interface ClayRenderImage {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly mime: 'image/webp';
  readonly buffer: Buffer;
  readonly sha256: string;
}

/** 渲染结果。 */
export interface ClayRenderResult {
  readonly images: readonly ClayRenderImage[];
  readonly receipt: ClayRenderReceipt;
  /** `sha256(irHash ∥ irVersion ∥ kitVersion ∥ presetVersion ∥ paletteHash)`。 */
  readonly renderKey: string;
  /** `sha256(renderKey ∥ viewSetVersion ∥ rendererVersion ∥ platform)`。 */
  readonly derivativeKey: string;
  /** 客户端 canonical IR 哈希（`sha256(canonicalJson(ir))`，键公式输入）。 */
  readonly irHash: string;
}

/** `/healthz` 结果。 */
export interface ClayRenderHealth {
  readonly ok: boolean;
  readonly service: string | null;
  readonly status: number;
}

/** `/version` 结果。 */
export interface ClayRenderVersionInfo {
  readonly service: string | null;
  readonly rendererVersion: string;
  readonly platform: string;
  readonly runtimeSha256: string | null;
  readonly threeVersion: string | null;
  readonly presetVersion: string;
  readonly viewSetVersion: string;
}

/** 客户端错误（统一错误面）。 */
export class ClayRenderClientError extends Error {
  public readonly code: ClayRenderClientErrorCode;
  public readonly status: number | null;
  public readonly retryable: boolean;
  public readonly requestId: string | null;
  public override readonly cause: unknown;

  /**
   * @param code 稳定错误码。
   * @param message 可读信息（不含上游堆栈/HTML）。
   * @param options 状态码/可重试/requestId/原始错误。
   */
  public constructor(
    code: ClayRenderClientErrorCode,
    message: string,
    options: {
      readonly status?: number | null;
      readonly retryable?: boolean;
      readonly requestId?: string | null;
      readonly cause?: unknown;
    } = {},
  ) {
    super(message);
    this.name = 'ClayRenderClientError';
    this.code = code;
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? defaultRetryable(code);
    this.requestId = options.requestId ?? null;
    this.cause = options.cause;
  }
}

/** 服务端错误码 → 是否可重试（payload 的 retryable 优先）。 */
export function defaultRetryable(code: ClayRenderClientErrorCode): boolean {
  switch (code) {
    case 'RENDER_QUEUE_FULL':
    case 'RENDER_TIMEOUT':
    case 'RENDER_INTERNAL':
    case 'RENDER_NETWORK':
      return true;
    default:
      return false;
  }
}

/** 计算 sha256（UTF-8 文本或二进制）。 */
export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/** 数字量化到 1e-4（-0 → 0；与 clay-kit canonicalJson 一致）。 */
export function quantize4(value: number): number {
  const quantized = Math.round(value * 10_000) / 10_000;
  return Object.is(quantized, -0) ? 0 : quantized;
}

/**
 * canonical JSON（与 `@guiwei/clay-kit#canonicalJson` 规则一致的最小实现）。
 *
 * @param value 仅允许 null/boolean/number/string/数组/普通对象。
 * @returns 键升序、数字量化 1e-4、无空白 JSON。
 * @throws Error 非有限数/undefined/函数/循环引用。
 */
export function canonicalJson(value: unknown): string {
  const seen = new WeakSet<object>();
  const encode = (current: unknown): string => {
    if (current === null) return 'null';
    switch (typeof current) {
      case 'boolean':
        return current ? 'true' : 'false';
      case 'number':
        if (!Number.isFinite(current)) throw new Error('canonicalJson: 数字必须有限');
        return JSON.stringify(quantize4(current));
      case 'string':
        return JSON.stringify(current);
      case 'object': {
        if (Array.isArray(current)) {
          if (seen.has(current)) throw new Error('canonicalJson: 循环引用');
          seen.add(current);
          const items = current.map((entry) => {
            if (entry === undefined) throw new Error('canonicalJson: 数组元素不能是 undefined');
            return encode(entry);
          });
          seen.delete(current);
          return `[${items.join(',')}]`;
        }
        const record = current as Record<string, unknown>;
        if (seen.has(record)) throw new Error('canonicalJson: 循环引用');
        seen.add(record);
        const keys = Object.keys(record).sort();
        const parts: string[] = [];
        for (const key of keys) {
          const entry = record[key];
          if (entry === undefined) throw new Error(`canonicalJson: ${key} 为 undefined`);
          parts.push(`${JSON.stringify(key)}:${encode(entry)}`);
        }
        seen.delete(record);
        return `{${parts.join(',')}}`;
      }
      default:
        throw new Error(`canonicalJson: 不支持的类型 ${typeof current}`);
    }
  };
  return encode(value);
}

/**
 * 计算 Clay IR 的 canonical 哈希（`sha256(canonicalJson(ir))`）。
 *
 * @param ir Clay IR。
 * @returns 64 位小写十六进制。
 */
export function hashClayIr(ir: ClayIrLike): string {
  return sha256Hex(canonicalJson(ir));
}

/**
 * 计算 palette 哈希（`sha256(canonicalJson(ir.palette))`）。
 *
 * @param palette IR palette。
 * @returns 64 位小写十六进制。
 */
export function hashClayPalette(palette: Readonly<Record<string, string>>): string {
  return sha256Hex(canonicalJson(palette));
}

/**
 * 计算 `renderKey`（02 章 §6.2：`sha256(irHash ∥ irVersion ∥ kitVersion ∥ presetVersion ∥ paletteHash)`，`∥` = `\n`）。
 *
 * @param input 组件值。
 * @returns 64 位小写十六进制。
 */
export function computeRenderKey(input: {
  readonly irHash: string;
  readonly irVersion: number;
  readonly kitVersion: string;
  readonly presetVersion: string;
  readonly paletteHash: string;
}): string {
  return sha256Hex(
    [input.irHash, String(input.irVersion), input.kitVersion, input.presetVersion, input.paletteHash].join('\n'),
  );
}

/**
 * 计算 `derivativeKey`（02 章 §6.2：`sha256(renderKey ∥ viewSetVersion ∥ rendererVersion ∥ platform)`）。
 *
 * @param input 组件值。
 * @returns 64 位小写十六进制。
 */
export function computeDerivativeKey(input: {
  readonly renderKey: string;
  readonly viewSetVersion: string;
  readonly rendererVersion: string;
  readonly platform: string;
}): string {
  return sha256Hex([input.renderKey, input.viewSetVersion, input.rendererVersion, input.platform].join('\n'));
}

/** 协议错误工厂。 */
export function protocolError(message: string, cause?: unknown): ClayRenderClientError {
  return new ClayRenderClientError('RENDER_PROTOCOL_INVALID', `渲染响应协议非法：${message}`, {
    retryable: false,
    cause,
  });
}

/** 判断 64 位小写十六进制。 */
function isHex64(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
}

/** 校验回执结构（不解析图片 buffer）。 */
export function validateRenderReceipt(raw: unknown): ClayRenderReceipt {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw protocolError('receipt 必须是对象');
  }
  const record = raw as Record<string, unknown>;
  if (record['schemaVersion'] !== CLAY_RENDER_SCHEMA_VERSION) {
    throw protocolError(`schemaVersion 必须为 ${CLAY_RENDER_SCHEMA_VERSION}`);
  }
  if (typeof record['requestId'] !== 'string' || record['requestId'].length === 0) {
    throw protocolError('requestId 缺失');
  }
  if (!isHex64(record['irHash'])) {
    throw protocolError('irHash 必须是 64 位小写十六进制');
  }
  if (typeof record['platform'] !== 'string' || record['platform'].length === 0) {
    throw protocolError('platform 缺失');
  }
  if (typeof record['renderMs'] !== 'number' || !Number.isFinite(record['renderMs']) || record['renderMs'] < 0) {
    throw protocolError('renderMs 非法');
  }
  const versions = record['versions'];
  if (typeof versions !== 'object' || versions === null || Array.isArray(versions)) {
    throw protocolError('versions 缺失');
  }
  const versionRecord = versions as Record<string, unknown>;
  for (const key of ['kitVersion', 'presetVersion', 'viewSetVersion', 'rendererVersion'] as const) {
    if (typeof versionRecord[key] !== 'string' || (versionRecord[key] as string).length === 0) {
      throw protocolError(`versions.${key} 缺失`);
    }
  }
  if (typeof versionRecord['irVersion'] !== 'number' || !Number.isInteger(versionRecord['irVersion'])) {
    throw protocolError('versions.irVersion 非法');
  }
  const stats = record['stats'];
  if (stats !== null && (typeof stats !== 'object' || Array.isArray(stats))) {
    throw protocolError('stats 必须是对象或 null');
  }
  const images = record['images'];
  if (!Array.isArray(images) || images.length === 0 || images.length > CLAY_RENDER_MAX_IMAGES) {
    throw protocolError(`images 数量必须在 1–${CLAY_RENDER_MAX_IMAGES}`);
  }
  const names = new Set<string>();
  for (const entry of images) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw protocolError('image 元数据必须是对象');
    }
    const image = entry as Record<string, unknown>;
    if (typeof image['name'] !== 'string' || image['name'].length === 0) {
      throw protocolError('image.name 非法');
    }
    if (names.has(image['name'])) {
      throw protocolError(`image 名称重复：${image['name']}`);
    }
    names.add(image['name']);
    if (image['mime'] !== 'image/webp') {
      throw protocolError(`image.mime 必须是 image/webp（${String(image['mime'])}）`);
    }
    for (const key of ['width', 'height', 'offset', 'length'] as const) {
      const value = image[key];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw protocolError(`image.${key} 必须是非负整数`);
      }
    }
    if ((image['width'] as number) <= 0 || (image['height'] as number) <= 0) {
      throw protocolError('图片宽高必须 >0');
    }
    if ((image['length'] as number) <= 0) {
      throw protocolError('image.length 必须 >0');
    }
    if (!isHex64(image['sha256'])) {
      throw protocolError('image.sha256 必须是 64 位小写十六进制');
    }
  }
  return raw as ClayRenderReceipt;
}

/** 判断 Buffer 是否是 WebP 容器（RIFF....WEBP）。 */
export function isWebpBuffer(buffer: Buffer): boolean {
  return (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

/** 帧解码结果。 */
export interface ClayRenderDecodedFrame {
  readonly receipt: ClayRenderReceipt;
  readonly images: readonly ClayRenderImage[];
}

/**
 * 解码二进制帧（`application/octet-stream`）。
 *
 * @param frame `u32 receiptLength | receipt JSON | WebP…`。
 * @returns 回执与图片（buffer 已切出且 sha256 校验通过）。
 * @throws {ClayRenderClientError} `RENDER_PROTOCOL_INVALID`（长度/边界/重叠/sha 不符）。
 */
export function decodeRenderFrame(frame: Buffer): ClayRenderDecodedFrame {
  if (frame.byteLength < 4) {
    throw protocolError(`帧长度 ${frame.byteLength} 不足 4 字节`);
  }
  const receiptLength = frame.readUInt32LE(0);
  if (receiptLength === 0) {
    throw protocolError('receipt 长度为 0');
  }
  if (receiptLength > CLAY_RENDER_MAX_RECEIPT_BYTES) {
    throw protocolError(`receipt 长度 ${receiptLength} 超过 ${CLAY_RENDER_MAX_RECEIPT_BYTES}`);
  }
  const receiptEnd = 4 + receiptLength;
  if (receiptEnd > frame.byteLength) {
    throw protocolError(`receipt 长度越界（${receiptEnd} > ${frame.byteLength}）`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(frame.subarray(4, receiptEnd).toString('utf8'));
  } catch (error: unknown) {
    throw protocolError('receipt JSON 解析失败', error);
  }
  const receipt = validateRenderReceipt(parsed);
  const intervals = receipt.images
    .map((image) => ({ name: image.name, start: image.offset, end: image.offset + image.length }))
    .sort((left, right) => left.start - right.start);
  for (const interval of intervals) {
    if (interval.end > frame.byteLength - receiptEnd) {
      throw protocolError(`图片 ${interval.name} 越界（end=${interval.end}）`);
    }
  }
  for (let index = 1; index < intervals.length; index += 1) {
    const previous = intervals[index - 1] as { name: string; end: number };
    const current = intervals[index] as { name: string; start: number };
    if (current.start < previous.end) {
      throw protocolError(`图片区间重叠：${previous.name} 与 ${current.name}`);
    }
  }
  const images: ClayRenderImage[] = [];
  let totalBytes = 0;
  for (const meta of receipt.images) {
    const start = receiptEnd + meta.offset;
    const end = start + meta.length;
    if (meta.length > CLAY_RENDER_MAX_IMAGE_BYTES) {
      throw protocolError(`图片 ${meta.name} 超过单图字节上限（${meta.length}）`);
    }
    totalBytes += meta.length;
    if (totalBytes > CLAY_RENDER_MAX_TOTAL_IMAGE_BYTES) {
      throw protocolError(`图片总字节超过上限（${totalBytes}）`);
    }
    const buffer = Buffer.from(frame.subarray(start, end));
    if (!isWebpBuffer(buffer)) {
      throw protocolError(`图片 ${meta.name} 不是 WebP 容器`);
    }
    const sha256 = sha256Hex(buffer);
    if (sha256 !== meta.sha256) {
      throw protocolError(`图片 ${meta.name} sha256 不符（收到 ${sha256.slice(0, 12)}… 期望 ${meta.sha256.slice(0, 12)}…）`);
    }
    images.push({ name: meta.name, width: meta.width, height: meta.height, mime: 'image/webp', buffer, sha256 });
  }
  return { receipt, images };
}

/**
 * 解码 JSON 调试编码（`?encoding=json`）。
 *
 * @param payload `{receipt, images:[{name,data(base64)}]}`。
 * @returns 与帧解码相同结构。
 */
export function decodeRenderJson(payload: unknown): ClayRenderDecodedFrame {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw protocolError('JSON 响应必须是对象');
  }
  const record = payload as Record<string, unknown>;
  const receipt = validateRenderReceipt(record['receipt']);
  const rawImages = record['images'];
  if (!Array.isArray(rawImages) || rawImages.length !== receipt.images.length) {
    throw protocolError('JSON images 与 receipt.images 数量不一致');
  }
  const byName = new Map<string, ClayRenderImage>();
  for (const entry of rawImages) {
    if (typeof entry !== 'object' || entry === null) {
      throw protocolError('JSON image 必须是对象');
    }
    const image = entry as Record<string, unknown>;
    const name = image['name'];
    if (typeof name !== 'string' || typeof image['data'] !== 'string') {
      throw protocolError('JSON image.name/data 缺失');
    }
    const meta = receipt.images.find((candidate) => candidate.name === name);
    if (meta === undefined) {
      throw protocolError(`JSON image「${name}」不在 receipt.images`);
    }
    const buffer = Buffer.from(image['data'], 'base64');
    if (buffer.byteLength > CLAY_RENDER_MAX_IMAGE_BYTES) {
      throw protocolError(`JSON 图片 ${name} 超过单图字节上限（${buffer.byteLength}）`);
    }
    if (!isWebpBuffer(buffer)) {
      throw protocolError(`JSON 图片 ${name} 不是 WebP 容器`);
    }
    const sha256 = sha256Hex(buffer);
    if (sha256 !== meta.sha256) {
      throw protocolError(`JSON 图片 ${name} sha256 不符`);
    }
    byName.set(name, { name, width: meta.width, height: meta.height, mime: 'image/webp', buffer, sha256 });
  }
  return { receipt, images: [...byName.values()] };
}

/** 由 views 推导期望图片名（hero 存在时服务端附带 thumb）。 */
export function expectedImageNames(views: readonly ClayRenderViewId[] | undefined): readonly string[] | null {
  if (views === undefined) return null;
  const names = new Set<string>(views);
  if (views.includes('hero')) names.add('thumb');
  return [...names];
}

/**
 * 校验返回图片集合与请求视角一致（精确等于请求视角 + hero 时的 thumb）。
 *
 * @throws {ClayRenderClientError} `RENDER_PROTOCOL_INVALID`。
 */
export function assertImageNames(images: readonly ClayRenderImage[], views: readonly ClayRenderViewId[] | undefined): void {
  const expected = expectedImageNames(views);
  if (expected === null) return;
  const got = new Set(images.map((image) => image.name));
  if (got.size !== expected.length || expected.some((name) => !got.has(name))) {
    throw protocolError(`返回视角集合不匹配（期望 ${expected.join(',')}，实际 ${[...got].join(',')}）`);
  }
}

/** 解析服务端错误 JSON（失败给协议错误）。 */
export function parseErrorPayload(payload: unknown, status: number): ClayRenderClientError {
  if (typeof payload === 'object' && payload !== null && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    const rawCode = typeof record['code'] === 'string' ? record['code'] : 'RENDER_INTERNAL';
    const code: ClayRenderClientErrorCode = RENDERER_ERROR_CODES.has(rawCode)
      ? (rawCode as RendererErrorCode)
      : 'RENDER_INTERNAL';
    const message =
      typeof record['message'] === 'string' && record['message'].length > 0
        ? record['message']
        : `渲染服务返回 ${status}`;
    const retryable = typeof record['retryable'] === 'boolean' ? record['retryable'] : defaultRetryable(code);
    return new ClayRenderClientError(code, message, { status, retryable });
  }
  return new ClayRenderClientError('RENDER_INTERNAL', `渲染服务返回 ${status} 且错误体非法`, {
    status,
    retryable: status >= 500,
  });
}

/** 读取正整数 env（非法抛配置错误）。 */
function readIntEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ClayRenderClientError(
      'RENDER_CONFIG_INVALID',
      `${name} 必须是 ${min}–${max} 的整数（实际「${raw}」）`,
      { retryable: false },
    );
  }
  return value;
}

/**
 * 从环境变量解析渲染客户端配置（只读；不写 `process.env`）。
 *
 * @param env 环境变量（缺省 `process.env`，测试可注入）。
 * @returns 校验后的配置。
 * @throws {ClayRenderClientError} `RENDERER_URL` 缺失/非法、超时/并发越界。
 */
export function readClayRenderClientConfig(env: NodeJS.ProcessEnv = process.env): ClayRenderClientConfig {
  const rawUrl = env['RENDERER_URL'];
  if (rawUrl === undefined || rawUrl.trim().length === 0) {
    throw new ClayRenderClientError('RENDER_CONFIG_INVALID', '缺少 RENDERER_URL（如 http://renderer:3210）');
  }
  let baseUrl: string;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('协议必须是 http/https');
    }
    if (parsed.search.length > 0 || parsed.hash.length > 0) {
      throw new Error('不允许 query/hash');
    }
    baseUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/u, '');
    if (baseUrl.endsWith('/v1')) {
      throw new Error('RENDERER_URL 不要包含 /v1（客户端自动拼接）');
    }
  } catch (error: unknown) {
    throw new ClayRenderClientError(
      'RENDER_CONFIG_INVALID',
      `RENDERER_URL 非法：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const rawToken = env['RENDERER_TOKEN'];
  const token = rawToken === undefined || rawToken.trim().length === 0 ? null : rawToken.trim();
  const timeoutMs = readIntEnv(env, 'RENDERER_TIMEOUT_MS', 60_000, 1_000, 300_000);
  const concurrency = readIntEnv(env, 'RENDERER_CONCURRENCY', 1, 1, 8);
  return { baseUrl, token, timeoutMs, concurrency };
}
