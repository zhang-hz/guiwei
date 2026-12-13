/**
 * 条码解码器：BarcodeDetector 快路径 + ZXing 可靠回退。
 *
 * 浏览器原生 `BarcodeDetector`（Chrome/Edge/部分 Android）速度快，但 Safari 与部分
 * WebView 不提供；ZXing 是纯 JS/WASM 无关的备用解码器，覆盖 EAN-13、UPC-A、Code 128、
 * 二维码等常见制式。两条路径都只接收调用方裁好的扫描框帧，识别失败返回 null，
 * 不生成占位条码，也不把「没有解码器」伪装成「没有条码」。
 *
 * 约束：
 * - `@zxing/library` 的 chunk 由首屏 modulepreload 预取，但模块求值延迟到第一次扫码：
 *   扫码按钮打开相机时才执行 454 KB 解码器，首屏启动不为未使用的扫码能力付解析成本；
 *   预取命中后扫码不再产生代码请求（首屏全量加载与路由零代码请求的约束不变）；
 * - 原生检测器按 `getSupportedFormats()` 过滤制式，构造失败时退回默认制式；
 * - 本模块不依赖 React/DOM 全局，测试可注入假检测器/假画布验证优先级与失败分支。
 */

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

/** 把原生/ZXing 制式名转成用户可读名称；未知返回 null。 */
export function barcodeFormatLabel(format: string | null | undefined): string | null {
  if (!format) return null;
  return FORMAT_LABELS[format] ?? null;
}

/** 解码引擎标识。 */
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

/** 待解码的一帧：原生检测器用 canvas，ZXing 用 RGBA 像素。 */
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
        // 单帧检测失败交给 ZXing 回退，不改变相机状态。
        return null;
      }
    },
  };
}

/** ZXing 模块类型（动态 import 的模块命名空间）。 */
type ZxingModule = typeof import("@zxing/library");

/** 进程内只加载/求值一次 ZXing；失败结果同样缓存，避免每帧重复 import。 */
let zxingModulePromise: Promise<ZxingModule | null> | null = null;

/**
 * 获取 ZXing 模块。
 *
 * 构建期把 ZXing 拆成独立 chunk 并由入口 HTML `modulepreload` 预取；这里用动态
 * `import()` 把求值延迟到第一次扫码。预取命中后 `import()` 直接复用模块表，不产生
 * 新请求。返回 `null` 表示宿主无法加载解码器，页面保留手动输入/系统相机降级。
 */
export function loadZxing(): Promise<ZxingModule | null> {
  zxingModulePromise ??= import("@zxing/library").catch(() => null);
  return zxingModulePromise;
}

/** RGBA 像素 → 灰度字节；已是单通道数据时直接复制。 */
export function toGrayscale(imageData: ImageData): Uint8ClampedArray {
  const { data, width, height } = imageData;
  const pixels = Math.max(0, width * height);
  if (data.length === pixels) return new Uint8ClampedArray(data);
  const gray = new Uint8ClampedArray(pixels);
  for (let index = 0; index < gray.length; index += 1) {
    const offset = index * 4;
    const red = data[offset] ?? 0;
    const green = data[offset + 1] ?? 0;
    const blue = data[offset + 2] ?? 0;
    // ITU-R BT.601 亮度权重；绿色权重更高，接近条码读取器的灰度预期。
    gray[index] = (red * 299 + green * 587 + blue * 114) / 1000;
  }
  return gray;
}

/** ZXing 制式枚举 → 展示名。 */
function zxingFormatLabel(lib: ZxingModule, format: number): string | null {
  switch (format) {
    case lib.BarcodeFormat.EAN_13:
      return "EAN-13";
    case lib.BarcodeFormat.EAN_8:
      return "EAN-8";
    case lib.BarcodeFormat.UPC_A:
      return "UPC-A";
    case lib.BarcodeFormat.UPC_E:
      return "UPC-E";
    case lib.BarcodeFormat.CODE_128:
      return "Code 128";
    case lib.BarcodeFormat.QR_CODE:
      return "二维码";
    default:
      return null;
  }
}

/**
 * 创建 ZXing 解码器（动态加载失败时返回 null）。
 *
 * 分别使用一维阅读器（EAN/UPC/Code 128）与二维码阅读器，而不是 `MultiFormatReader`：
 * 多制式阅读器在每次未命中时都会向 console 打印 FormatException，实时扫描每秒 4–5 次会
 * 刷满控制台；逐个 reader 捕获异常可以保持「无码」为静默常态。
 *
 * `TRY_HARDER` 提高倾斜/低对比条码的识别率；反色图片（深底浅码）再试一次。
 */
export async function createZxingBarcodeDecoder(): Promise<BarcodeDecoder | null> {
  const lib = await loadZxing();
  if (!lib) return null;
  type ZxingResult = InstanceType<ZxingModule["Result"]>;
  const hints = new Map<number, unknown>();
  hints.set(lib.DecodeHintType.POSSIBLE_FORMATS as number, [
    lib.BarcodeFormat.EAN_13,
    lib.BarcodeFormat.EAN_8,
    lib.BarcodeFormat.UPC_A,
    lib.BarcodeFormat.UPC_E,
    lib.BarcodeFormat.CODE_128,
    lib.BarcodeFormat.QR_CODE,
  ]);
  hints.set(lib.DecodeHintType.TRY_HARDER as number, true);
  let oneD: InstanceType<ZxingModule["MultiFormatOneDReader"]>;
  let qr: InstanceType<ZxingModule["QRCodeReader"]>;
  try {
    oneD = new lib.MultiFormatOneDReader(hints as never);
    qr = new lib.QRCodeReader();
  } catch {
    return null;
  }
  const decodeBitmap = (
    luminance: ConstructorParameters<ZxingModule["HybridBinarizer"]>[0],
  ): ZxingResult | null => {
    const bitmap = new lib.BinaryBitmap(new lib.HybridBinarizer(luminance));
    for (const reader of [oneD, qr]) {
      try {
        return reader.decode(bitmap, hints as never);
      } catch {
        // 该制式没有命中，继续尝试下一个阅读器。
      }
    }
    return null;
  };
  return {
    engine: "zxing",
    async decode(frame: DecodeFrame): Promise<DecodedBarcode | null> {
      try {
        const { width, height } = frame.imageData;
        if (width <= 0 || height <= 0) return null;
        const gray = toGrayscale(frame.imageData);
        const source = new lib.RGBLuminanceSource(gray, width, height);
        const result = decodeBitmap(source) ?? decodeBitmap(source.invert());
        if (!result) return null;
        const rawValue = result.getText()?.trim();
        if (!rawValue) return null;
        return {
          rawValue,
          format: zxingFormatLabel(lib, result.getBarcodeFormat()),
          engine: "zxing",
        };
      } catch {
        return null;
      }
    },
  };
}

/**
 * 创建原生二维码检测器（只声明 `qr_code`）。
 *
 * 配对扫码只接受二维码；限制制式可以避免一维商品条码被反复识别成「非登录二维码」
 * 并触发无意义提示。原生 API 不支持二维码时返回 null，由 ZXing 回退。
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
        // 单帧检测失败交给 ZXing 回退，不改变相机状态。
        return null;
      }
    },
  };
}

/**
 * 创建 ZXing 二维码解码器（`QRCodeReader` + `TRY_HARDER`）。
 *
 * 只构造二维码阅读器：配对二维码是 URL，一维码阅读器只会增加每帧无效计算；反色
 * 屏幕（深底浅码）再试一次。ZXing 模块在第一次调用时求值，失败返回 null。
 */
export async function createZxingQrDecoder(): Promise<BarcodeDecoder | null> {
  const lib = await loadZxing();
  if (!lib) return null;
  const hints = new Map<number, unknown>();
  hints.set(lib.DecodeHintType.TRY_HARDER as number, true);
  let reader: InstanceType<ZxingModule["QRCodeReader"]>;
  try {
    reader = new lib.QRCodeReader();
  } catch {
    return null;
  }
  const decodeBitmap = (
    luminance: ConstructorParameters<ZxingModule["HybridBinarizer"]>[0],
  ): ReturnType<InstanceType<ZxingModule["QRCodeReader"]>["decode"]> | null => {
    const bitmap = new lib.BinaryBitmap(new lib.HybridBinarizer(luminance));
    try {
      return reader.decode(bitmap, hints as never);
    } catch {
      return null;
    }
  };
  return {
    engine: "zxing",
    async decode(frame: DecodeFrame): Promise<DecodedBarcode | null> {
      const { width, height } = frame.imageData;
      if (width <= 0 || height <= 0) return null;
      try {
        const source = new lib.RGBLuminanceSource(toGrayscale(frame.imageData), width, height);
        const result = decodeBitmap(source) ?? decodeBitmap(source.invert());
        const rawValue = result?.getText()?.trim();
        if (!rawValue) return null;
        return { rawValue, format: "二维码", engine: "zxing" };
      } catch {
        return null;
      }
    },
  };
}

/** 二维码解码器组合：原生快路径优先，ZXing 回退。 */
export interface QrDecoderSet {
  /** 按尝试顺序排列的解码器。 */
  decoders: BarcodeDecoder[];
  /** 是否有原生 BarcodeDetector。 */
  hasNative: boolean;
  /** 是否有 ZXing 回退。 */
  hasZxing: boolean;
}

/**
 * 创建二维码解码器组合（原生与 ZXing 并行准备）。
 *
 * @param nativeCtor 原生检测器构造器（测试注入；默认取浏览器全局）。
 * @returns 按「原生优先、ZXing 回退」排序的解码器；两者都不可用时 `decoders` 为空。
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

/** 解码器组合：原生优先，ZXing 回退。 */
export interface BarcodeDecoderSet {
  /** 按尝试顺序排列的解码器。 */
  decoders: BarcodeDecoder[];
  /** 是否有原生快路径。 */
  hasNative: boolean;
  /** 是否有 ZXing 回退。 */
  hasZxing: boolean;
}

/** 创建解码器组合（并行加载原生与 ZXing）。 */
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
 * 原生检测器失败（无结果/抛错）时继续用 ZXing；全部失败返回 null。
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
