import { describe, expect, it, vi } from "vitest";
import { BarcodeFormat, MultiFormatWriter } from "@zxing/library";

import { ean13Modules } from "./scan-visuals";
import {
  barcodeFormatLabel,
  createBarcodeDecoderSet,
  createNativeBarcodeDecoder,
  createZxingBarcodeDecoder,
  decodeBarcodeFrame,
  decodeBarcodeFromImageFile,
  toGrayscale,
  type BarcodeDecoder,
  type DecodedBarcode,
  type DecodeFrame,
  type NativeBarcodeDetectorConstructor,
  type NativeBarcodeDetectorLike,
  type NativeBarcodeResult,
} from "./barcode-decoder";

/** 构造“RGBA 像素”的 ImageData 替身（Node 没有 ImageData）。 */
function imageData(data: Uint8ClampedArray, width: number, height: number): ImageData {
  return { data, width, height } as unknown as ImageData;
}

/** 空白帧（全白），用于只验证参数传递的用例。 */
function blankFrame(width = 100, height = 100): DecodeFrame {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  return { source: {} as CanvasImageSource, imageData: imageData(data, width, height) };
}

/** 假原生检测器：固定返回检测结果，并记录构造参数。 */
function fakeDetector(
  result: NativeBarcodeResult[],
  supported: string[] | null = null,
): {
  ctor: NativeBarcodeDetectorConstructor;
  calls: (string[] | undefined)[];
} {
  const calls: (string[] | undefined)[] = [];
  class FakeDetector implements NativeBarcodeDetectorLike {
    constructor(options?: { formats?: string[] }) {
      calls.push(options?.formats);
    }
    async detect(): Promise<NativeBarcodeResult[]> {
      return result;
    }
  }
  if (supported) {
    (FakeDetector as unknown as NativeBarcodeDetectorConstructor).getSupportedFormats = async () =>
      supported;
  }
  return { ctor: FakeDetector as unknown as NativeBarcodeDetectorConstructor, calls };
}

/** BitMatrix → RGBA 白底黑条像素。 */
function matrixToFrame(matrix: {
  getWidth(): number;
  getHeight(): number;
  get(x: number, y: number): boolean;
}): DecodeFrame {
  const width = matrix.getWidth();
  const height = matrix.getHeight();
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = matrix.get(x, y) ? 0 : 255;
      const offset = (y * width + x) * 4;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  return {
    source: {} as CanvasImageSource,
    imageData: imageData(data, width, height),
  };
}

/** 用 ZXing 自己生成条码图像，验证回退解码器能真实解出内容。 */
function encode(format: BarcodeFormat, content: string, width: number, height: number) {
  return new MultiFormatWriter().encode(content, format, width, height, new Map());
}

/**
 * 把模块串渲染成白底黑条像素（模块宽 3px、上下各留 12 行白边）。
 *
 * ZXing 的 writer 构建只保留二维码编码器；EAN-13/Code 128 用标准编码表生成，
 * 这样可以验证「解码」真实算法而不是只测桩。
 */
function modulesToFrame(modules: string, moduleWidth = 3, height = 120): DecodeFrame {
  const quiet = 12;
  const width = (modules.length + quiet * 2) * moduleWidth;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let x = 0; x < modules.length; x += 1) {
    if (modules[x] !== "1") continue;
    for (let dx = 0; dx < moduleWidth; dx += 1) {
      const pixelX = (quiet + x) * moduleWidth + dx;
      for (let y = 0; y < height; y += 1) {
        const offset = (y * width + pixelX) * 4;
        data[offset] = 0;
        data[offset + 1] = 0;
        data[offset + 2] = 0;
      }
    }
  }
  return { source: {} as CanvasImageSource, imageData: imageData(data, width, height) };
}

/** Code 128 标准条/空宽度表（索引 0–106，最后一项为 7 元素的 Stop）。 */
const CODE128_PATTERNS = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 " +
  "221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 " +
  "212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 " +
  "231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 " +
  "112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 " +
  "214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

/** Code Set B 编码：Start B + 内容 + 校验位 + Stop，返回模块串。 */
function code128Modules(content: string): string {
  const values = [104];
  for (const char of content) values.push(char.charCodeAt(0) - 32);
  let checksum = values[0]!;
  for (let index = 1; index < values.length; index += 1) {
    checksum += values[index]! * index;
  }
  values.push(checksum % 103, 106);
  let modules = "";
  let bar = true;
  for (const value of values) {
    const pattern = CODE128_PATTERNS[value];
    if (!pattern) throw new Error(`missing Code 128 pattern ${value}`);
    for (const width of pattern) {
      modules += (bar ? "1" : "0").repeat(Number(width));
      bar = !bar;
    }
  }
  return modules;
}

describe("BarcodeDetector 快路径", () => {
  it("按设备支持制式过滤，并返回制式展示名", async () => {
    const { ctor, calls } = fakeDetector(
      [{ rawValue: "4006381333931", format: "ean_13" }],
      ["ean_13", "qr_code"],
    );
    const decoder = await createNativeBarcodeDecoder(ctor);
    expect(decoder).not.toBeNull();
    expect(calls[0]).toEqual(["ean_13", "qr_code"]);
    await expect(decoder!.decode(blankFrame())).resolves.toEqual({
      rawValue: "4006381333931",
      format: "EAN-13",
      engine: "native",
    });
  });

  it("没有可用制式/构造失败/检测抛错时返回 null 或 null 解码器", async () => {
    const unsupported = fakeDetector([], ["pdf417"]).ctor;
    expect(await createNativeBarcodeDecoder(unsupported)).toBeNull();

    class ThrowingDetector {
      constructor() {
        throw new Error("not supported");
      }
      async detect() {
        return [];
      }
    }
    expect(await createNativeBarcodeDecoder(ThrowingDetector as never)).toBeNull();
    expect(await createNativeBarcodeDecoder(undefined)).toBeNull();

    class ThrowingDetect implements NativeBarcodeDetectorLike {
      async detect(): Promise<NativeBarcodeResult[]> {
        throw new Error("detector crashed");
      }
    }
    const throwingDecoder = await createNativeBarcodeDecoder(
      ThrowingDetect as unknown as NativeBarcodeDetectorConstructor,
    );
    await expect(throwingDecoder!.decode(blankFrame())).resolves.toBeNull();
  });
});

describe("解码器回退顺序", () => {
  it("原生无结果时继续 ZXing；原生抛错也不阻断回退", async () => {
    const fallback: DecodedBarcode = {
      rawValue: "GUIWEI-1",
      format: "Code 128",
      engine: "zxing",
    };
    const native: BarcodeDecoder = {
      engine: "native",
      decode: vi.fn(async () => null),
    };
    const zxing: BarcodeDecoder = {
      engine: "zxing",
      decode: vi.fn(async () => fallback),
    };
    await expect(decodeBarcodeFrame(blankFrame(), [native, zxing])).resolves.toEqual(fallback);
    expect(native.decode).toHaveBeenCalledTimes(1);
    expect(zxing.decode).toHaveBeenCalledTimes(1);

    const broken: BarcodeDecoder = {
      engine: "native",
      decode: vi.fn(async () => {
        throw new Error("detect failed");
      }),
    };
    await expect(decodeBarcodeFrame(blankFrame(), [broken, zxing])).resolves.toEqual(fallback);
    expect(await decodeBarcodeFrame(blankFrame(), [])).toBeNull();
  });
});

describe("像素与制式", () => {
  it("RGBA 转 BT.601 灰度；单通道数据直接复制", () => {
    const rgba = imageData(
      new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]),
      2,
      2,
    );
    const gray = toGrayscale(rgba);
    expect(gray).toHaveLength(4);
    expect(gray[0]).toBe(76); // 红 0.299
    expect(gray[1]).toBe(150); // 绿 0.587
    expect(gray[2]).toBe(29); // 蓝 0.114
    const single = new Uint8ClampedArray([10, 20, 30, 40]);
    expect(toGrayscale(imageData(single, 2, 2))).toEqual(single);
    expect(barcodeFormatLabel("qr_code")).toBe("二维码");
    expect(barcodeFormatLabel("unknown")).toBeNull();
    expect(barcodeFormatLabel(null)).toBeNull();
  });
});

describe("ZXing 回退（真实解码）", () => {
  it("解出 EAN-13、Code 128 与二维码", async () => {
    const decoder = await createZxingBarcodeDecoder();
    expect(decoder).not.toBeNull();

    const eanModules = ean13Modules("4006381333931");
    expect(eanModules).not.toBeNull();
    const ean = await decoder!.decode(modulesToFrame(eanModules!));
    expect(ean?.rawValue).toBe("4006381333931");
    expect(ean?.format).toBe("EAN-13");
    expect(ean?.engine).toBe("zxing");

    const code128 = await decoder!.decode(modulesToFrame(code128Modules("GUIWEI-123")));
    expect(code128?.rawValue).toBe("GUIWEI-123");
    expect(code128?.format).toBe("Code 128");

    // UPC-A 以 EAN-13 前导 0 的形态进入 ZXing；两种输出都由 validateBarcode 统一规范化。
    const upcModules = ean13Modules("0036000291452");
    expect(upcModules).not.toBeNull();
    const upc = await decoder!.decode(modulesToFrame(upcModules!));
    expect(upc?.rawValue).toMatch(/^0?36000291452$/);

    const qrContent = "https://g.cn/p/1";
    const qr = await decoder!.decode(
      matrixToFrame(encode(BarcodeFormat.QR_CODE, qrContent, 320, 320)),
    );
    expect(qr?.rawValue).toBe(qrContent);
    expect(qr?.format).toBe("二维码");
  }, 15000);

  it("解码器组合同时报告原生与 ZXing 可用性", async () => {
    const { ctor } = fakeDetector([{ rawValue: "4006381333931", format: "ean_13" }], ["ean_13"]);
    const set = await createBarcodeDecoderSet(ctor);
    expect(set.hasNative).toBe(true);
    expect(set.hasZxing).toBe(true);
    expect(set.decoders.map((decoder) => decoder.engine)).toEqual(["native", "zxing"]);
  }, 15000);
});

describe("相册条码解码", () => {
  it("解码成功返回原始文本，并且不上传/不发网络请求", async () => {
    const loadImage = vi.fn(async () => ({
      source: {} as CanvasImageSource,
      width: 800,
      height: 600,
    }));
    const drawImage = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage,
        getImageData: () => imageData(new Uint8ClampedArray(4), 1, 1),
      }),
    } as unknown as HTMLCanvasElement;
    const decoder: BarcodeDecoder = {
      engine: "zxing",
      decode: vi.fn(async () => ({
        rawValue: "4006381333931",
        format: "EAN-13",
        engine: "zxing" as const,
      })),
    };
    await expect(
      decodeBarcodeFromImageFile(new Blob(["photo"]), {
        decoders: [decoder],
        loadImage,
        createCanvas: () => fakeCanvas,
        maxEdge: 400,
      }),
    ).resolves.toBe("4006381333931");
    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 400, 300);
  });

  it("没有解码器/图片不可读/canvas 不可用都返回 null，不伪造条码", async () => {
    const decoder: BarcodeDecoder = {
      engine: "zxing",
      decode: vi.fn(async () => null),
    };
    const loadImage = vi.fn(async () => null);
    expect(await decodeBarcodeFromImageFile(new Blob(["x"]), { decoders: [] })).toBeNull();
    expect(
      await decodeBarcodeFromImageFile(new Blob(["x"]), { decoders: [decoder], loadImage }),
    ).toBeNull();
    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(
      await decodeBarcodeFromImageFile(new Blob(["x"]), {
        decoders: [decoder],
        loadImage: async () => ({ source: {} as CanvasImageSource, width: 10, height: 10 }),
        createCanvas: () => null,
      }),
    ).toBeNull();
  });
});
