/**
 * 标签渲染验收脚本的公共工具：PNG/PDF 读取、二维码双解码器、PDF 栅格化、重采样矩阵与像素比较。
 *
 * 职责：为 `scripts/verify-label-render.mjs` 提供可复用的验收原语（不受 ops test 调度约束的
 * 渲染自测脚本）；只读渲染产物，不修改源码/资产/数据库。
 *
 * 边界：不渲染标签、不写证据文件（由主脚本负责）、不访问网络/数据库；不进入生产依赖。
 * 依赖方向：`sharp`（后端依赖，读图/重采样）、`@zxing/library`/`jsqr`（根 devDependency，
 * 解码验收）、node 标准库与 poppler CLI（pdftoppm/pdftotext/pdfinfo）。工具侧不回写渲染实现。
 *
 * 关键不变量：
 * - 解码输入统一转成灰度/ RGBA 原始缓冲后再喂两个解码器；ZXing 用灰度 Uint8ClampedArray
 *   （RGBLuminanceSource 对 BYTES_PER_ELEMENT=1 的输入按单通道处理）；
 * - 所有重采样变体保持确定输入/输出；JPEG 变体只用于鲁棒性验收，不进入渲染产物；
 * - PDF 栅格化只读临时文件，dpi 由调用方指定（203dpi → 与 1× dots 一一对应）。
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import jsQR from 'jsqr';
import sharp from 'sharp';
import * as zx from '@zxing/library';

/** promisify execFile。 */
export const execFileAsync = promisify(execFile);

/**
 * 执行只读 CLI 命令。
 *
 * @param command 命令名（pdftoppm/pdftotext/pdfinfo）。
 * @param args 参数。
 * @returns stdout。
 * @throws Error 命令失败（带 stderr 尾部；不含敏感信息）。
 */
export async function runCommand(command, args) {
  try {
    const { stdout } = await execFileAsync(command, args, { maxBuffer: 32 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const stderr = typeof error?.stderr === 'string' ? error.stderr.split('\n').slice(-5).join('\n') : '';
    throw new Error(`${command} 失败：${error instanceof Error ? error.message : String(error)}\n${stderr}`);
  }
}

/** 计算 Buffer 的 SHA-256。 */
export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * 把 PNG/JPEG 字节读为原始像素。
 *
 * @param buffer 图像字节（PNG/JPEG）。
 * @returns 宽/高/RGBA/灰度（Uint8ClampedArray）。
 */
export async function readImageRaw(buffer) {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels = new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
  const luminance = new Uint8ClampedArray(info.width * info.height);
  for (let index = 0; index < luminance.length; index += 1) {
    const offset = index * 4;
    luminance[index] = Math.round((pixels[offset] * 299 + pixels[offset + 1] * 587 + pixels[offset + 2] * 114) / 1000);
  }
  return { width: info.width, height: info.height, rgba: pixels, luminance };
}

/**
 * jsQR 解码（灰度输入）。
 *
 * @param buffer 图像字节。
 * @returns 解码文本；失败返回 null。
 */
export async function decodeWithJsQr(buffer) {
  const raw = await readImageRaw(buffer);
  const rgba = new Uint8ClampedArray(raw.width * raw.height * 4);
  for (let index = 0; index < raw.width * raw.height; index += 1) {
    const value = raw.luminance[index];
    rgba[index * 4] = value;
    rgba[index * 4 + 1] = value;
    rgba[index * 4 + 2] = value;
    rgba[index * 4 + 3] = 255;
  }
  const result = jsQR(rgba, raw.width, raw.height);
  return result === null ? null : result.data;
}

/**
 * ZXing QR 码解码（灰度输入，QRCodeReader 限定格式）。
 *
 * @param buffer 图像字节。
 * @returns 解码文本；失败返回 null。
 */
export async function decodeWithZxing(buffer) {
  const raw = await readImageRaw(buffer);
  try {
    const source = new zx.RGBLuminanceSource(raw.luminance, raw.width, raw.height);
    const bitmap = new zx.BinaryBitmap(new zx.HybridBinarizer(source));
    const hints = new Map();
    hints.set(zx.DecodeHintType.TRY_HARDER, true);
    const result = new zx.QRCodeReader().decode(bitmap, hints);
    return result.getText();
  } catch {
    return null;
  }
}

/**
 * 双解码器解码并比较期望文本。
 *
 * @param buffer 图像字节。
 * @param expected 期望载荷。
 * @returns `{jsqr, zxing, jsqrOk, zxingOk}`。
 */
export async function decodeBoth(buffer, expected) {
  const [jsqr, zxing] = await Promise.all([decodeWithJsQr(buffer), decodeWithZxing(buffer)]);
  return { jsqr, zxing, jsqrOk: jsqr === expected, zxingOk: zxing === expected };
}

/** 重采样变体名（顺序即证据顺序；与 spike 11 类一致）。 */
export const RESAMPLE_VARIANT_NAMES = [
  'clean',
  'low_contrast_soft',
  'low_contrast_strong',
  'resize_75pct',
  'resize_150pct',
  'resize_down_to_1x',
  'jpeg_q80',
  'jpeg_q60',
  'jpeg_q40',
  'blur_sigma_0.7',
  'photo_sim_downscale_jpeg70',
];

/**
 * 生成 11 类重采样变体（数字域鲁棒性验收；不代表打印件/相机实测）。
 *
 * @param buffer 2× RGB PNG 字节。
 * @returns 变体数组：`{name, kind, buffer}`。
 */
export async function buildResampleVariants(buffer) {
  const metadata = await sharp(buffer).metadata();
  const width = metadata.width ?? 0;
  const variants = [];
  const png = (pipeline) => pipeline.png({ compressionLevel: 9 }).toBuffer();
  for (const name of RESAMPLE_VARIANT_NAMES) {
    let kind = 'png';
    let output;
    switch (name) {
      case 'clean':
        output = await png(sharp(buffer));
        break;
      case 'low_contrast_soft':
        output = await remapContrast(buffer, 60, 226);
        break;
      case 'low_contrast_strong':
        output = await remapContrast(buffer, 95, 210);
        break;
      case 'resize_75pct':
        output = await png(sharp(buffer).resize({ width: Math.round(width * 0.75), kernel: 'lanczos3' }));
        break;
      case 'resize_150pct':
        output = await png(sharp(buffer).resize({ width: Math.round(width * 1.5), kernel: 'lanczos3' }));
        break;
      case 'resize_down_to_1x':
        output = await png(sharp(buffer).resize({ width: Math.round(width / 2), kernel: 'lanczos3' }));
        break;
      case 'jpeg_q80':
        kind = 'jpeg';
        output = await sharp(buffer).jpeg({ quality: 80 }).toBuffer();
        break;
      case 'jpeg_q60':
        kind = 'jpeg';
        output = await sharp(buffer).jpeg({ quality: 60 }).toBuffer();
        break;
      case 'jpeg_q40':
        kind = 'jpeg';
        output = await sharp(buffer).jpeg({ quality: 40 }).toBuffer();
        break;
      case 'blur_sigma_0.7':
        output = await png(sharp(buffer).blur(0.7));
        break;
      case 'photo_sim_downscale_jpeg70':
        kind = 'jpeg';
        output = await sharp(buffer)
          .resize({ width: Math.round(width / 2), kernel: 'lanczos3' })
          .jpeg({ quality: 70 })
          .toBuffer();
        break;
      default:
        throw new Error(`未知重采样变体：${name}`);
    }
    variants.push({ name, kind, buffer: output });
  }
  return variants;
}

/**
 * 对比度重映射（模拟打印浓度不足/光照差）：把 0..255 线性映射到 [dark, light]。
 *
 * @param buffer PNG 字节。
 * @param dark 黑点目标值（如 60/95）。
 * @param light 白点目标值（如 226/210）。
 * @returns 重映射后的 PNG 字节。
 */
export async function remapContrast(buffer, dark, light) {
  const raw = await readImageRaw(buffer);
  const rgba = Buffer.from(raw.rgba);
  for (let offset = 0; offset < rgba.length; offset += 4) {
    const value = rgba[offset];
    const mapped = Math.round(dark + (value / 255) * (light - dark));
    rgba[offset] = mapped;
    rgba[offset + 1] = mapped;
    rgba[offset + 2] = mapped;
  }
  return sharp(rgba, { raw: { width: raw.width, height: raw.height, channels: 4 } })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** 判断两图像像素是否几乎完全一致（用于 1×/2× 布局一致性断言）。 */
export function pixelDiffRatio(a, b) {
  if (a.length !== b.length) return 1;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) diff += 1;
  }
  return diff / a.length;
}

/** 把 RGB/RGBA 原始像素二值化为 0/255 灰度数组。 */
export function toBinaryGray(raw) {
  const output = new Uint8Array(raw.width * raw.height);
  for (let index = 0; index < output.length; index += 1) {
    output[index] = raw.luminance[index] >= 128 ? 255 : 0;
  }
  return output;
}

/** 区域裁剪为二值数组。 */
export function cropBinary(gray, width, region) {
  const { x0, y0, x1, y1 } = region;
  const output = [];
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) output.push(gray[y * width + x]);
  }
  return output;
}

/** 两二值区域的黑像素 IoU（intersection/union；两者全白时返回 1）。 */
export function binaryIoU(a, b) {
  let intersection = 0;
  let union = 0;
  for (let index = 0; index < a.length; index += 1) {
    const aBlack = a[index] === 0;
    const bBlack = b[index] === 0;
    if (aBlack && bBlack) intersection += 1;
    if (aBlack || bBlack) union += 1;
  }
  return union === 0 ? 1 : intersection / union;
}

/**
 * 容差二值 IoU（允许栅格化引擎 1–2px 的 hinting/取整差异；PDF 栅格 vs canvas 参考图用）。
 *
 * @param a 二值灰度数组（0/255）。
 * @param b 二值灰度数组（0/255）。
 * @param width 图像宽。
 * @param region 区域 `{x0,y0,x1,y1}`。
 * @param tolerance 容差半径（像素，Chebyshev 距离）。
 * @returns precision/recall/f1（黑像素为前景）。
 * @remarks PDF 文本区不要求逐像素一致（poppler 与 Skia hinting 不同），容差 IoU 用于
 * 证明“文字确实落在同一位置”；QR 区仍用严格 IoU=1 断言。
 */
export function tolerantBinaryIoU(a, b, width, region, tolerance = 1) {
  const countForeground = (image) => {
    let count = 0;
    for (let y = region.y0; y < region.y1; y += 1) {
      for (let x = region.x0; x < region.x1; x += 1) {
        if (image[y * width + x] === 0) count += 1;
      }
    }
    return count;
  };
  const nearForeground = (image, x, y) => {
    for (let dy = -tolerance; dy <= tolerance; dy += 1) {
      for (let dx = -tolerance; dx <= tolerance; dx += 1) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < region.x0 || nx >= region.x1 || ny < region.y0 || ny >= region.y1) continue;
        if (image[ny * width + nx] === 0) return true;
      }
    }
    return false;
  };
  let matchedA = 0;
  let matchedB = 0;
  for (let y = region.y0; y < region.y1; y += 1) {
    for (let x = region.x0; x < region.x1; x += 1) {
      if (a[y * width + x] === 0 && nearForeground(b, x, y)) matchedA += 1;
      if (b[y * width + x] === 0 && nearForeground(a, x, y)) matchedB += 1;
    }
  }
  const totalA = countForeground(a);
  const totalB = countForeground(b);
  const precision = totalA === 0 ? 1 : matchedA / totalA;
  const recall = totalB === 0 ? 1 : matchedB / totalB;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1: Number(f1.toFixed(4)) };
}

/** 把 PNG 字节写入文件（自动建目录）。 */
export async function writePng(filePath, buffer) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, buffer);
  return filePath;
}

/**
 * PDF 栅格化为 PNG（poppler `pdftoppm -r <dpi> -png -singlefile`）。
 *
 * @param pdfPath PDF 文件路径。
 * @param dpi 目标 dpi（标签校验用 203）。
 * @param outputPrefix 输出前缀（不带扩展名）。
 * @returns PNG 文件路径与字节。
 */
export async function rasterizePdf(pdfPath, dpi, outputPrefix) {
  await mkdir(path.dirname(outputPrefix), { recursive: true });
  await runCommand('pdftoppm', ['-r', String(dpi), '-png', '-singlefile', pdfPath, outputPrefix]);
  const pngPath = `${outputPrefix}.png`;
  return { path: pngPath, buffer: await readFile(pngPath) };
}

/**
 * 提取 PDF 文本（poppler `pdftotext -layout`）。
 *
 * @param pdfPath PDF 文件路径。
 * @returns 文本内容。
 */
export async function extractPdfText(pdfPath) {
  return runCommand('pdftotext', ['-layout', pdfPath, '-']);
}

/**
 * 读取 PDF 页面尺寸（poppler `pdfinfo`）。
 *
 * @param pdfPath PDF 路径。
 * @returns 页数与第一页宽高（pt）。
 */
export async function readPdfInfo(pdfPath) {
  const output = await runCommand('pdfinfo', [pdfPath]);
  const pages = Number(/^Pages:\s+(\d+)$/mu.exec(output)?.[1] ?? Number.NaN);
  const size = /^Page size:\s+([\d.]+) x ([\d.]+) pts/mu.exec(output);
  return {
    pages,
    widthPt: size === null ? Number.NaN : Number(size[1]),
    heightPt: size === null ? Number.NaN : Number(size[2]),
  };
}

/** 读取 PNG 文件为原始像素（便捷封装）。 */
export async function readPngFile(filePath) {
  return readImageRaw(await readFile(filePath));
}
