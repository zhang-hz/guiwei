/**
 * 标签 PNG 编码：1× 1-bit 灰度（203dpi）与 2×/3× RGB 纯黑白（406/609dpi）。
 *
 * 职责：把已二值化的画布像素编码为打印/分享用的 PNG，并写入严格 pHYs；1× 用 1-bit 灰度
 * 写出、2×/3× 用 RGB 8-bit 写出，两种编码均为自实现 PNG 块（sharp 不暴露 bitDepth=1，且
 * sharp `withMetadata` 会写入 iCCP/eXIf 元数据，与「无 ICC/无 EXIF」的打印约束冲突，故不用它编码）。
 *
 * 边界：不做渲染/布局/解码识读；不写文件；不做 JPEG/缩放（重采样只出现在验收脚本）。
 * 依赖方向：node `zlib`/`crypto`、`constants.ts`、`canvas-render.ts`（像素类型）；
 * 渲染层依赖本模块，本模块不反向依赖 canvas/PDF/sharp。
 *
 * 关键不变量：
 * - 1× PNG：colorType=0、bitDepth=1、无 alpha、pHYs=7992 px/m（203dpi），1=白/0=黑；
 * - 2×/3× PNG：RGB 8-bit、仅 0/255、无 alpha、pHYs=15984/23976 px/m；
 * - 长宽比严格等于标签（W:H），不添加留白/边框/阴影/圆角；
 * - 相同输入像素 → 相同字节（无时间戳/文本/ICC/EXIF 块，块序列固定 IHDR/pHYs/IDAT/IEND）。
 */
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

import {
  PNG_PIXELS_PER_METER_1X,
  PNG_PIXELS_PER_METER_2X,
  PNG_PIXELS_PER_METER_3X,
} from './constants.js';
import { binarizePixels, type BinaryCanvasPixels, type LabelCanvasResult } from './canvas-render.js';

/** PNG 签名。 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** CRC-32 查表（PNG 块校验）。 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let k = 0; k < 8; k += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();

/** 计算 CRC-32。 */
function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 构造 PNG 块（长度 + 类型 + 数据 + CRC）。 */
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/** 构造 IHDR 数据。 */
function ihdrData(width: number, height: number, bitDepth: number, colorType: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[10] = 0; // 压缩方法
  ihdr[11] = 0; // 过滤方法
  ihdr[12] = 0; // 非隔行
  return ihdr;
}

/** 构造 pHYs 数据（单位 meter）。 */
function physData(pixelsPerMeter: number): Buffer {
  const phys = Buffer.alloc(9);
  phys.writeUInt32BE(pixelsPerMeter, 0);
  phys.writeUInt32BE(pixelsPerMeter, 4);
  phys[8] = 1;
  return phys;
}

/**
 * 把 1× 画布编码为 1-bit 灰度 PNG（pHYs 7992）。
 *
 * @param result 1× 栅格化结果。
 * @returns PNG 字节（colorType=0、bitDepth=1、无 alpha）。
 * @throws RangeError scale≠1 时抛出（2×/3× 走 {@link encodeRgbPng}）。
 * @remarks 1-bit 灰度：MSB 在前，1=白/0=黑；扫描行 filter=0；zlib level=9 固定。
 */
export function encodeMono1BitPng(result: LabelCanvasResult): Buffer {
  if (result.scale !== 1) throw new RangeError('1-bit PNG 只能由 1× 画布编码');
  const pixels = binarizePixels(readPixels(result));
  const width = result.widthPx;
  const height = result.heightPx;
  const rowBytes = Math.ceil(width / 8);
  const raw = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (rowBytes + 1);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < width; x += 1) {
      if (pixels[y * width + x] === 255) {
        raw[rowStart + 1 + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdrData(width, height, 1, 0)),
    pngChunk('pHYs', physData(PNG_PIXELS_PER_METER_1X)),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 读取 1×/2×/3× 画布像素。 */
function readPixels(result: LabelCanvasResult): BinaryCanvasPixels {
  const context = result.canvas.getContext('2d');
  const image = context.getImageData(0, 0, result.widthPx, result.heightPx);
  return { width: result.widthPx, height: result.heightPx, rgba: image.data };
}

/** 2×/3× 的 pHYs 映射。 */
function pixelsPerMeterForScale(scale: 2 | 3): number {
  return scale === 2 ? PNG_PIXELS_PER_METER_2X : PNG_PIXELS_PER_METER_3X;
}

/**
 * 把 2×/3× 画布编码为 RGB 8-bit 纯黑白 PNG（pHYs 15984/23976）。
 *
 * @param result 2×/3× 栅格化结果。
 * @returns PNG 字节（colorType=2、bitDepth=8、无 alpha、无 ICC/EXIF）。
 * @throws RangeError scale=1 时抛出（1× 走 {@link encodeMono1BitPng}）。
 * @remarks 像素按亮度阈值 128 二值化为 0/255；扫描行用 Up 过滤（PNG filter=2）提高压缩率，
 * zlib level=9；块序列固定为 IHDR/pHYs/IDAT/IEND，无时间戳/文本/ICC/EXIF。
 */
export async function encodeRgbPng(result: LabelCanvasResult): Promise<Buffer> {
  if (result.scale !== 2 && result.scale !== 3) throw new RangeError('RGB PNG 只能由 2×/3× 画布编码');
  const pixels = binarizePixels(readPixels(result));
  const width = result.widthPx;
  const height = result.heightPx;
  const bytesPerRow = width * 3;
  const raw = Buffer.alloc((bytesPerRow + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (bytesPerRow + 1);
    raw[rowStart] = 2; // filter: Up
    for (let x = 0; x < width; x += 1) {
      const value = pixels[y * width + x]!;
      const offset = rowStart + 1 + x * 3;
      // Up 过滤必须用上一行的**原始**像素（不能用手里已过滤的字节再次相减，否则逐行累积失真）。
      const previous = y === 0 ? 0 : pixels[(y - 1) * width + x]!;
      const filtered = (value - previous) & 0xff;
      raw[offset] = filtered;
      raw[offset + 1] = filtered;
      raw[offset + 2] = filtered;
    }
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdrData(width, height, 8, 2)),
    pngChunk('pHYs', physData(pixelsPerMeterForScale(result.scale as 2 | 3))),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNG 元数据解析结果（验收断言用）。 */
export interface PngInfo {
  /** 宽（px）。 */
  readonly width: number;
  /** 高（px）。 */
  readonly height: number;
  /** 位深。 */
  readonly bitDepth: number;
  /** 颜色类型（0=灰度，2=RGB）。 */
  readonly colorType: number;
  /** 是否含 alpha 通道。 */
  readonly hasAlpha: boolean;
  /** pHYs（px/m）；缺失为 null。 */
  readonly pixelsPerMeter: number | null;
  /** pHYs 单位（1=meter）。 */
  readonly pixelsPerMeterUnit: number | null;
  /** 字节数。 */
  readonly bytes: number;
  /** SHA-256。 */
  readonly sha256: string;
  /** 块类型序列（断言无 tEXt/tIME 等非确定性块）。 */
  readonly chunks: readonly string[];
}

/**
 * 解析 PNG 关键元数据（尺寸/位深/颜色类型/pHYs/块序列）。
 *
 * @param buffer PNG 字节。
 * @returns 元数据；非法 PNG 抛 Error。
 */
export function readPngInfo(buffer: Buffer): PngInfo {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('不是 PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let pixelsPerMeter: number | null = null;
  let pixelsPerMeterUnit: number | null = null;
  const chunks: string[] = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    chunks.push(type);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
    } else if (type === 'pHYs') {
      pixelsPerMeter = data.readUInt32BE(0);
      pixelsPerMeterUnit = data[8]!;
    }
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  return {
    width,
    height,
    bitDepth,
    colorType,
    hasAlpha: colorType === 4 || colorType === 6,
    pixelsPerMeter,
    pixelsPerMeterUnit,
    bytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    chunks,
  };
}
