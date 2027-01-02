/**
 * 条码解码器：BarcodeDetector 快路径 + zxing-wasm 回退。
 *
 * 浏览器原生 `BarcodeDetector`（Chrome/Edge/部分 Android）速度快，但 Safari 与部分
 * WebView 不提供；回退使用 zxing-wasm（ZXing-C++ 编译的 WASM），覆盖 EAN-13、EAN-8、
 * UPC-A、UPC-E、Code 128 与二维码。两条路径都只接收调用方裁好的扫描框帧，识别失败返回
 * null，不生成占位条码，也不把「没有解码器」伪装成「没有条码」。
 *
 * 约束：
 * - zxing-wasm 的 JS 胶水独立成 `zxing-vendor` chunk，由入口 HTML `modulepreload` 预取，
 *   模块求值延迟到第一次扫码；reader WASM 二进制不进入首屏预取，首次打开扫码或相册解码
 *   时通过 Vite `?url` 产出的本地带 hash 资产获取（`VITE_ASSET_BASE_URL` 配置时随站点
 *   CDN），之后由浏览器 HTTP 缓存与 Service Worker 运行时缓存复用；不使用包默认的
 *   jsDelivr 定位器，不产生外部 CDN 请求；
 * - WASM 通过 `prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true })`
 *   显式注入；加载失败时解码器返回 null，页面保留手动输入/系统相机降级，下一次打开扫码
 *   可重试；
 * - 原生检测器按 `getSupportedFormats()` 过滤制式，构造失败时退回默认制式；
 * - 本模块不依赖 React/DOM 全局，测试可注入假检测器/假画布，并通过替换 fetch 验证本地
 *   WASM 加载与失败分支。
 */

import zxingReaderWasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import type {
  ReadInputBarcodeFormat,
  ReadResult,
  ReaderOptions,
} from "zxing-wasm/reader";

/** 扫码支持的制式（原生 API 名称）。 */
export const SCAN_BARCODE_FORMATS = [
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_128",
  "qr_code",
] as const;

/** 扫码制式名称。 */
export type ScanBarcodeFormat = (typeof SCAN_BARCODE_FORMATS)[number];

/** 制式 → 用户可读名称。 */
const FORMAT_LABELS: Record<string, string> = {
  ean_13: "EAN-13",
  ean_8: "EAN-8",
  upc_a: "UPC-A",
  upc_e: "UPC-E",
  code_128: "Code 128",
  qr_code: "二维码",
};

/** 把原生 BarcodeDetector 制式名转成用户可读名称；未知返回 null。 */
export function barcodeFormatLabel(format: string | null | undefined): string | null {
  if (!format) return null;
  return FORMAT_LABELS[format] ?? null;
}

/** 解码引擎标识；`zxing` 表示 zxing-wasm 回退。 */
export type BarcodeEngine = "native" | "zxing";

/** 解码结果。 */
export interface DecodedBarcode {
  /** 条码原始文本（未做业务校验）。 */
  rawValue: string;
  /** 制式展示名（如 EAN-13/二维码）；未知为 null。 */
  format: string | null;
  /** 命中的解码引擎。 */
  engine: BarcodeEngine;
}

/** 待解码的一帧：原生检测器用 canvas，zxing-wasm 用 RGBA 像素。 */
export interface DecodeFrame {
  /** 可传给 BarcodeDetector.detect 的源（canvas 或 ImageData）。 */
  source: CanvasImageSource;
  /** 扫描框像素（RGBA）。 */
  imageData: ImageData;
}

/** 解码器统一接口。 */
export interface BarcodeDecoder {
  readonly engine: BarcodeEngine;
  /** 解码一帧；未识别返回 null（可预期的模糊/无码不是异常）。 */
  decode(frame: DecodeFrame): Promise<DecodedBarcode | null>;
}

/** 原生 BarcodeDetector 的检测结果（结构最小化）。 */
export interface NativeBarcodeResult {
  rawValue: string;
  format?: string;
}

/** 原生 BarcodeDetector 实例（结构最小化）。 */
export interface NativeBarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<NativeBarcodeResult[]>;
}

/** 原生 BarcodeDetector 构造器（结构最小化）。 */
export interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

/** 读取浏览器原生 BarcodeDetector；不存在返回 undefined。 */
export function getNativeBarcodeDetectorConstructor():
  | NativeBarcodeDetectorConstructor
  | undefined {
  if (typeof globalThis === "undefined") return undefined;
  return (globalThis as { BarcodeDetector?: NativeBarcodeDetectorConstructor }).BarcodeDetector;
}

/**
 * 创建原生 BarcodeDetector 解码器。
 *
 * @param ctor 检测器构造器（默认取浏览器全局，测试可注入）。
 * @returns 浏览器不支持/构造失败时返回 null。
 */
export async function createNativeBarcodeDecoder(
  ctor: NativeBarcodeDetectorConstructor | undefined = getNativeBarcodeDetectorConstructor(),
): Promise<BarcodeDecoder | null> {
  if (!ctor) return null;
  let formats: string[] = [...SCAN_BARCODE_FORMATS];
  if (typeof ctor.getSupportedFormats === "function") {
    const supported = await ctor.getSupportedFormats().catch(() => null);
    if (supported) {
      formats = formats.filter((format) => supported.includes(format));
      if (formats.length === 0) return null;
    }
  }
  const instantiate = (requested: string[] | null): NativeBarcodeDetectorLike | null => {
    try {
      return requested ? new ctor({ formats: requested }) : new ctor();
    } catch {
      return null;
    }
  };
  const detector = instantiate(formats) ?? instantiate(null);
  if (!detector) return null;
  return {
    engine: "native",
    async decode(frame: DecodeFrame): Promise<DecodedBarcode | null> {
      try {
        const codes = await detector.detect(frame.source);
        const first = codes.find(
          (code) => typeof code.rawValue === "string" && code.rawValue.trim().length > 0,
        );
        if (!first) return null;
        return {
          rawValue: first.rawValue.trim(),
          format: barcodeFormatLabel(first.format),
          engine: "native",
        };
      } catch {
        // 单帧检测失败交给 zxing-wasm 回退，不改变相机状态。
        return null;
      }
    },
  };
}

/** zxing-wasm 回退读取的制式（规范名）。 */
const ZXING_BARCODE_FORMATS: readonly ReadInputBarcodeFormat[] = [
  "EAN13",
  "EAN8",
  "UPCA",
  "UPCE",
  "Code128",
  "QRCode",
];

/** 二维码回退只读 QRCode，避免一维码被误识别进配对/标签流程。 */
const ZXING_QR_FORMATS: readonly ReadInputBarcodeFormat[] = ["QRCode"];

/**
 * 读取选项：倾斜、旋转、反色、多尺度与 2D 降噪由 zxing-cpp 在同一次调用内处理。
 *
 * `tryDenoise` 只作用于二维码等 2D 制式；保留全部开关以覆盖旧标签照片的低对比、
 * 缺角与逆光场景，单帧计算量由扫描循环节流控制。
 */
const ZXING_READER_OPTIONS = {
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  tryDenoise: true,
} satisfies Omit<ReaderOptions, "formats">;

/** zxing-wasm 规范制式名 → 用户可读名称；未知或空值返回 null。 */
const ZXING_FORMAT_LABELS: Record<string, string> = {
  QRCode: "二维码",
  EAN13: "EAN-13",
  EAN8: "EAN-8",
  UPCA: "UPC-A",
  UPCE: "UPC-E",
  Code128: "Code 128",
};

/**
 * 把 zxing-wasm 返回的制式名转成用户可读名称。
 *
 * @param format zxing-wasm `ReadResult.format`（如 `QRCode`、`EAN13`）。
 * @returns 展示名；未映射的制式返回 null。
 */
export function zxingFormatLabel(format: string | null | undefined): string | null {
  if (!format) return null;
  return ZXING_FORMAT_LABELS[format] ?? null;
}

/**
 * 解析 zxing-wasm 的 `extra`，取回 UPC-E 的 8 位原始值。
 *
 * zxing-cpp 把 UPC-E 的 `text` 展开成 13 位，原值只在 `extra.UPCE`；页面按用户看到的
 * 8 位数展示并交给共享校验规范化，因此优先取原值。`extra` 在固定版本 3.1.9 中是 JSON
 * 文本，解析失败时返回 null，由调用方退回 `text`。
 *
 * @param extra zxing-wasm `ReadResult.extra`。
 * @returns 合法的 8 位 UPC-E 原值；缺失或非 JSON 时返回 null。
 */
function readUpceExtra(extra: string): string | null {
  if (!extra) return null;
  try {
    const parsed: unknown = JSON.parse(extra);
    if (typeof parsed !== "object" || parsed === null || !("UPCE" in parsed)) return null;
    const value = (parsed as { UPCE?: unknown }).UPCE;
    return typeof value === "string" && /^\d{8}$/u.test(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * 取得读取结果用于页面解码的原始文本。
 *
 * UPC-E 优先使用 `extra.UPCE` 的 8 位原值以保持页面展示与校验制式；其余制式直接使用
 * `text`。
 */
function zxingResultText(result: ReadResult): string {
  const original = result.format === "UPCE" ? readUpceExtra(result.extra) : null;
  return original ?? result.text;
}

/**
 * zxing-wasm 回退运行时：已注入本地 WASM 的读取函数。
 *
 * 模块加载与 WASM 实例化在进程内缓存；调用方只等待 `readBarcodes`，不应重复实例化。
 */
export interface ZxingReaderRuntime {
  /**
   * 读取一帧中的条码。
   *
   * @param input 扫描框像素（RGBA ImageData）。
   * @param options 制式与算法开关。
   * @returns zxing-wasm 读取结果；未识别时为空数组。
   */
  readBarcodes(input: ImageData, options: ReaderOptions): Promise<ReadResult[]>;
}

/** 成功的运行时在进程内复用；失败后清空缓存，下一次扫码可重试。 */
let zxingRuntimePromise: Promise<ZxingReaderRuntime | null> | null = null;

/**
 * 读取随站点构建产出的本地 reader WASM 二进制。
 *
 * `zxing_reader.wasm?url` 由 Vite 导入为带内容 hash 的本地资产 URL（`assets/wasm/...`，
 * CDN 模式为站点自己的 CDN 基址），不会回退到包默认的 jsDelivr 定位器。
 */
async function fetchZxingReaderWasm(): Promise<ArrayBuffer> {
  const response = await fetch(zxingReaderWasmUrl, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`zxing-wasm reader asset request failed: ${response.status}`);
  }
  return response.arrayBuffer();
}

/**
 * 动态加载 zxing-wasm reader，并把本地 WASM 字节显式注入模块。
 *
 * 注入 `wasmBinary` 会覆盖库默认的 `locateFile`（指向 jsDelivr），保证加载链路只访问
 * 站点自己的静态资产。
 */
async function initializeZxingRuntime(): Promise<ZxingReaderRuntime> {
  const [reader, wasmBinary] = await Promise.all([
    import("zxing-wasm/reader"),
    fetchZxingReaderWasm(),
  ]);
  await reader.prepareZXingModule({
    overrides: { wasmBinary },
    fireImmediately: true,
  });
  return {
    readBarcodes: (input, options) => reader.readBarcodes(input, options),
  };
}

/**
 * 获取已注入本地 WASM 的 zxing-wasm reader 运行时。
 *
 * 成功结果在进程内复用；动态 import、WASM 获取或编译失败时返回 null 并清空缓存，
 * 下一次扫码会重新尝试，避免把一次网络抖动固定成永久不可用。调用方与原生检测器并行
 * 等待，不阻塞相机取流。
 *
 * @returns 可用运行时；加载或实例化失败时为 null。
 */
export async function loadZxingReaderRuntime(): Promise<ZxingReaderRuntime | null> {
  zxingRuntimePromise ??= initializeZxingRuntime().catch(() => null);
  const runtime = await zxingRuntimePromise;
  if (!runtime) zxingRuntimePromise = null;
  return runtime;
}

/**
 * 创建 zxing-wasm 回退解码器。
 *
 * 反色、旋转、多尺度与降噪由 zxing-cpp 在同一次读取中处理，不再对灰度与反色各解码
 * 一次；读取失败按未识别返回 null。
 *
 * @param formats 允许读取的制式（规范名）。
 * @returns 运行时不可用时返回 null。
 */
async function createZxingDecoder(
  formats: readonly ReadInputBarcodeFormat[],
): Promise<BarcodeDecoder | null> {
  const runtime = await loadZxingReaderRuntime();
  if (!runtime) return null;
  const options: ReaderOptions = { ...ZXING_READER_OPTIONS, formats: [...formats] };
  return {
    engine: "zxing",
    async decode(frame: DecodeFrame): Promise<DecodedBarcode | null> {
      const { width, height } = frame.imageData;
      if (width <= 0 || height <= 0) return null;
      try {
        const results = await runtime.readBarcodes(frame.imageData, options);
        for (const result of results) {
          if (!result.isValid) continue;
          const rawValue = zxingResultText(result).trim();
          if (!rawValue) continue;
          return {
            rawValue,
            format: zxingFormatLabel(result.format),
            engine: "zxing",
          };
        }
        return null;
      } catch {
        // 单帧读取失败（像素/内存异常）按未识别处理，不改变相机状态。
        return null;
      }
    },
  };
}

/**
 * 创建完整条码回退解码器（1D + 二维码）。
 *
 * @returns zxing-wasm 运行时不可用时返回 null。
 */
export async function createZxingBarcodeDecoder(): Promise<BarcodeDecoder | null> {
  return createZxingDecoder(ZXING_BARCODE_FORMATS);
}

/**
 * 创建原生二维码检测器（只声明 `qr_code`）。
 *
 * 配对扫码只接受二维码；限制制式可以避免一维商品条码被反复识别成「非登录二维码」
 * 并触发无意义提示。原生 API 不支持二维码时返回 null，由 zxing-wasm 回退。
 */
export async function createNativeQrDecoder(
  ctor: NativeBarcodeDetectorConstructor | undefined = getNativeBarcodeDetectorConstructor(),
): Promise<BarcodeDecoder | null> {
  if (!ctor) return null;
  if (typeof ctor.getSupportedFormats === "function") {
    const supported = await ctor.getSupportedFormats().catch(() => null);
    if (supported !== null && !supported.includes("qr_code")) return null;
  }
  let created: NativeBarcodeDetectorLike | null = null;
  try {
    created = new ctor({ formats: ["qr_code"] });
  } catch {
    try {
      created = new ctor();
    } catch {
      created = null;
    }
  }
  const detector = created;
  if (!detector) return null;
  return {
    engine: "native",
    async decode(frame: DecodeFrame): Promise<DecodedBarcode | null> {
      try {
        const codes = await detector.detect(frame.source);
        const first = codes.find(
          (code) => typeof code.rawValue === "string" && code.rawValue.trim().length > 0,
        );
        if (!first) return null;
        return {
          rawValue: first.rawValue.trim(),
          format: "二维码",
          engine: "native",
        };
      } catch {
        // 单帧检测失败交给 zxing-wasm 回退，不改变相机状态。
        return null;
      }
    },
  };
}

/**
 * 创建 zxing-wasm 二维码解码器（只声明 `QRCode`）。
 *
 * 配对扫码和标签码只接受二维码；限制制式可以避免一维商品条码被反复识别成「非登录
 * 二维码」。反色、旋转、多尺度与降噪由 zxing-cpp 在同一次读取中处理；运行时不可用时
 * 返回 null。
 *
 * @returns zxing-wasm 运行时不可用时返回 null。
 */
export async function createZxingQrDecoder(): Promise<BarcodeDecoder | null> {
  return createZxingDecoder(ZXING_QR_FORMATS);
}

/** 二维码解码器组合：原生快路径优先，zxing-wasm 回退。 */
export interface QrDecoderSet {
  /** 按尝试顺序排列的解码器。 */
  decoders: BarcodeDecoder[];
  /** 是否有原生 BarcodeDetector。 */
  hasNative: boolean;
  /** 是否有 zxing-wasm 回退。 */
  hasZxing: boolean;
}

/**
 * 创建二维码解码器组合（原生与 zxing-wasm 并行准备）。
 *
 * @param nativeCtor 原生检测器构造器（测试注入；默认取浏览器全局）。
 * @returns 按「原生优先、zxing-wasm 回退」排序的解码器；两者都不可用时 `decoders` 为空。
 */
export async function createQrDecoderSet(
  nativeCtor: NativeBarcodeDetectorConstructor | undefined = getNativeBarcodeDetectorConstructor(),
): Promise<QrDecoderSet> {
  const [native, zxing] = await Promise.all([
    createNativeQrDecoder(nativeCtor),
    createZxingQrDecoder(),
  ]);
  return {
    decoders: [native, zxing].filter((decoder): decoder is BarcodeDecoder => decoder !== null),
    hasNative: native !== null,
    hasZxing: zxing !== null,
  };
}

/** 解码器组合：原生优先，zxing-wasm 回退。 */
export interface BarcodeDecoderSet {
  /** 按尝试顺序排列的解码器。 */
  decoders: BarcodeDecoder[];
  /** 是否有原生快路径。 */
  hasNative: boolean;
  /** 是否有 zxing-wasm 回退。 */
  hasZxing: boolean;
}

/** 创建解码器组合（并行加载原生与 zxing-wasm）。 */
export async function createBarcodeDecoderSet(
  nativeCtor: NativeBarcodeDetectorConstructor | undefined = getNativeBarcodeDetectorConstructor(),
): Promise<BarcodeDecoderSet> {
  const [native, zxing] = await Promise.all([
    createNativeBarcodeDecoder(nativeCtor),
    createZxingBarcodeDecoder(),
  ]);
  return {
    decoders: [native, zxing].filter((decoder): decoder is BarcodeDecoder => decoder !== null),
    hasNative: native !== null,
    hasZxing: zxing !== null,
  };
}

/**
 * 依次尝试解码器，返回第一个成功结果。
 *
 * 原生检测器失败（无结果/抛错）时继续用 zxing-wasm；全部失败返回 null。
 */
export async function decodeBarcodeFrame(
  frame: DecodeFrame,
  decoders: readonly BarcodeDecoder[],
): Promise<DecodedBarcode | null> {
  for (const decoder of decoders) {
    try {
      const result = await decoder.decode(frame);
      if (result && result.rawValue.trim().length > 0) return result;
    } catch {
      // 单个解码器异常不阻断其余解码器。
    }
  }
  return null;
}

/** 创建扫码用 canvas；无 DOM 时返回 null。 */
export function createScanCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** 已解码的图片来源（ImageBitmap 或 HTMLImageElement）。 */
export interface DecodeImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** 释放 ImageBitmap/object URL。 */
  release?: () => void;
}

/** 图片加载器（测试注入）。 */
export type ImageSourceLoader = (file: Blob) => Promise<DecodeImageSource | null>;

/**
 * 浏览器图片加载：优先 createImageBitmap，失败回退 `<img>` + object URL。
 *
 * 相册里的条码照片只在本机解码，不上传服务端。
 */
export async function loadBrowserImageSource(file: Blob): Promise<DecodeImageSource | null> {
  const createBitmap = (
    globalThis as { createImageBitmap?: (blob: Blob) => Promise<ImageBitmap> }
  ).createImageBitmap;
  if (typeof createBitmap === "function") {
    try {
      const bitmap = await createBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Safari 某些版本对 HEIC/大图 createImageBitmap 失败，继续走 <img>。
    }
  }
  if (typeof document === "undefined" || typeof URL === "undefined") return null;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("image load failed"));
      image.src = url;
    });
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      URL.revokeObjectURL(url);
      return null;
    }
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** 相册条码解码选项。 */
export interface DecodeImageOptions {
  /** 复用已创建的解码器；省略时创建组合。 */
  decoders?: readonly BarcodeDecoder[];
  /** 图片加载器（测试注入）。 */
  loadImage?: ImageSourceLoader;
  /** canvas 工厂（测试注入）。 */
  createCanvas?: () => HTMLCanvasElement | null;
  /** 解码前缩放的最长边，默认 1600px。 */
  maxEdge?: number;
}

/**
 * 从相册照片中解码一个条码（本机完成，不上传）。
 *
 * @returns 首个识别到的条码文本；没有识别到/解码器不可用/图片不可读时返回 null。
 */
export async function decodeBarcodeFromImageFile(
  file: Blob,
  options: DecodeImageOptions = {},
): Promise<string | null> {
  const decoders =
    options.decoders ?? (await createBarcodeDecoderSet()).decoders;
  if (decoders.length === 0) return null;
  const loadImage = options.loadImage ?? loadBrowserImageSource;
  const image = await loadImage(file);
  if (!image) return null;
  try {
    if (!image.width || !image.height) return null;
    const maxEdge = options.maxEdge ?? 1600;
    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = options.createCanvas
      ? options.createCanvas()
      : createScanCanvas(width, height);
    if (!canvas) return null;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image.source, 0, 0, width, height);
    const imageData = context.getImageData(0, 0, width, height);
    const result = await decodeBarcodeFrame(
      { source: canvas as unknown as CanvasImageSource, imageData },
      decoders,
    );
    return result?.rawValue ?? null;
  } finally {
    image.release?.();
  }
}
