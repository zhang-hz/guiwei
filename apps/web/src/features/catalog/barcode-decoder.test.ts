/// <reference types="node" />
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  prepareZXingModule as prepareWriterModule,
  writeBarcode,
} from "zxing-wasm/writer";

import { barcodeModules } from "./scan-visuals";
import {
  barcodeFormatLabel,
  createBarcodeDecoderSet,
  createNativeBarcodeDecoder,
  createZxingBarcodeDecoder,
  createZxingQrDecoder,
  decodeBarcodeFrame,
  decodeBarcodeFromImageFile,
  zxingFormatLabel,
  type BarcodeDecoder,
  type DecodedBarcode,
  type DecodeFrame,
  type NativeBarcodeDetectorConstructor,
  type NativeBarcodeDetectorLike,
  type NativeBarcodeResult,
} from "./barcode-decoder";

const require = createRequire(import.meta.url);
const readerWasm = readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));
const writerWasm = readFileSync(require.resolve("zxing-wasm/writer/zxing_writer.wasm"));

/** Node 读取的 Buffer 转成 Emscripten `wasmBinary` 需要的独立 ArrayBuffer。 */
function arrayBufferFrom(buffer: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy.buffer;
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = String(input);
  // 回退解码器只能请求本地带 hash 的 WASM 资产，不能回退到包默认的 jsDelivr。
  expect(url).toContain("zxing_reader");
  expect(url).not.toMatch(/jsdelivr|fastly/iu);
  return new Response(new Uint8Array(readerWasm), {
    status: 200,
    headers: { "Content-Type": "application/wasm" },
  });
});

beforeAll(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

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

/**
 * 把模块串渲染成白底黑条像素（模块宽 3px、上下各留 12 行白边）。
 *
 * EAN/UPC 用 `scan-visuals` 的同一编码表合成；Code 128 用标准宽度表合成，
 * 这样验证的是真实解码算法而不是桩。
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

/** 单通道条码符号 → RGBA 解码帧。 */
function symbolToFrame(symbol: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}): DecodeFrame {
  const { data, width, height } = symbol;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = data[index] ?? 0;
    const offset = index * 4;
    rgba[offset] = value;
    rgba[offset + 1] = value;
    rgba[offset + 2] = value;
    rgba[offset + 3] = 255;
  }
  return { source: {} as CanvasImageSource, imageData: imageData(rgba, width, height) };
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

let writerReady: Promise<unknown> | null = null;

/** 用 zxing-wasm writer 合成二维码像素；只用于测试夹具，不进入生产依赖路径。 */
async function qrFrame(content: string): Promise<DecodeFrame> {
  writerReady ??= prepareWriterModule({
    overrides: { wasmBinary: arrayBufferFrom(writerWasm) },
    fireImmediately: true,
  });
  await writerReady;
  const encoded = await writeBarcode(content, { format: "QRCode", scale: 3 });
  if (encoded.error) throw new Error(encoded.error);
  return symbolToFrame(encoded.symbol);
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
  it("原生无结果时继续 zxing-wasm；原生抛错也不阻断回退", async () => {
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

describe("制式映射", () => {
  it("原生与 zxing-wasm 的制式名都映射到现有展示名", () => {
    expect(barcodeFormatLabel("ean_13")).toBe("EAN-13");
    expect(barcodeFormatLabel("qr_code")).toBe("二维码");
    expect(barcodeFormatLabel("unknown")).toBeNull();
    expect(barcodeFormatLabel(null)).toBeNull();

    expect(zxingFormatLabel("QRCode")).toBe("二维码");
    expect(zxingFormatLabel("EAN13")).toBe("EAN-13");
    expect(zxingFormatLabel("EAN8")).toBe("EAN-8");
    expect(zxingFormatLabel("UPCA")).toBe("UPC-A");
    expect(zxingFormatLabel("UPCE")).toBe("UPC-E");
    expect(zxingFormatLabel("Code128")).toBe("Code 128");
    expect(zxingFormatLabel("DataMatrix")).toBeNull();
    expect(zxingFormatLabel(undefined)).toBeNull();
  });
});

describe("zxing-wasm 回退（真实解码）", () => {
  it("通过本地 WASM 初始化运行时，成功后在进程内复用", async () => {
    const decoder = await createZxingQrDecoder();
    expect(decoder).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requested = String(fetchMock.mock.calls[0]?.[0]);
    expect(requested).toContain("zxing_reader");
    expect(requested).not.toMatch(/jsdelivr|fastly/iu);

    await createZxingQrDecoder();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("解出 EAN-13、EAN-8、UPC-A、UPC-E、Code 128 与二维码", async () => {
    const decoder = await createZxingBarcodeDecoder();
    expect(decoder).not.toBeNull();

    const eanModules = barcodeModules("4006381333931", "ean13");
    expect(eanModules).not.toBeNull();
    const ean = await decoder!.decode(modulesToFrame(eanModules!));
    expect(ean).toEqual({ rawValue: "4006381333931", format: "EAN-13", engine: "zxing" });

    const ean8Modules = barcodeModules("96385074", "ean8");
    expect(ean8Modules).not.toBeNull();
    const ean8 = await decoder!.decode(modulesToFrame(ean8Modules!));
    expect(ean8).toEqual({ rawValue: "96385074", format: "EAN-8", engine: "zxing" });

    // zxing-cpp 将 UPC-A 归一化为 EAN-13 前导 0 文本；共享校验对同一数字串输出同一查询值。
    const upcModules = barcodeModules("036000291452", "upca");
    expect(upcModules).not.toBeNull();
    const upc = await decoder!.decode(modulesToFrame(upcModules!));
    expect(upc?.rawValue).toMatch(/^0{0,2}36000291452$/u);
    expect(upc?.format).toBe("EAN-13");

    const upceModules = barcodeModules("00000019", "upce");
    expect(upceModules).not.toBeNull();
    const upce = await decoder!.decode(modulesToFrame(upceModules!));
    expect(upce).toEqual({ rawValue: "00000019", format: "UPC-E", engine: "zxing" });

    const code128 = await decoder!.decode(modulesToFrame(code128Modules("GUIWEI-123")));
    expect(code128).toEqual({ rawValue: "GUIWEI-123", format: "Code 128", engine: "zxing" });

    const qrContent = "https://g.cn/p/1";
    const qr = await decoder!.decode(await qrFrame(qrContent));
    expect(qr).toEqual({ rawValue: qrContent, format: "二维码", engine: "zxing" });
  }, 20000);

  it("二维码解码器只接受二维码，不误读一维码", async () => {
    const decoder = await createZxingQrDecoder();
    expect(decoder).not.toBeNull();
    const eanModules = barcodeModules("4006381333931", "ean13");
    expect(eanModules).not.toBeNull();
    await expect(decoder!.decode(modulesToFrame(eanModules!))).resolves.toBeNull();

    const qrContent = "https://g.cn/p/2";
    await expect(decoder!.decode(await qrFrame(qrContent))).resolves.toEqual({
      rawValue: qrContent,
      format: "二维码",
      engine: "zxing",
    });
  }, 20000);

  it("解码器组合同时报告原生与 zxing-wasm 可用性", async () => {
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
