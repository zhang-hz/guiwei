/**
 * 图片魔数嗅探：校验声明 MIME 与实际字节一致，并显式识别 HEIC/HEIF。
 *
 * 职责：在上传写入/完成阶段用文件头判断真实格式，实现「伪造 MIME 拒绝」与
 * 「HEIC/HEIF 声明为白名单 MIME 时 415」的口径（ADR-158）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.8（上传校验链）、§7.11（媒体端点）；
 * `docs/architecture/backend/media-and-models.md` §5（上传协议与校验）。
 *
 * 约束：只读前 64 字节，不解码、不信任客户端 MIME；判定失败一律 fail closed。
 */
import { unsupportedFormat } from './errors.js';

/** 支持的图片 MIME（ADR-158 收敛后的白名单）。 */
export const UPLOAD_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'] as const;

/** 支持的图片 MIME 类型。 */
export type UploadImageMime = (typeof UPLOAD_IMAGE_MIMES)[number];

/** 嗅探出的格式。 */
export type DetectedImageFormat = 'jpeg' | 'png' | 'webp' | 'avif' | 'heic' | 'heif' | 'unknown';

/** 嗅探所需的文件头长度。 */
export const SNIFF_BYTES = 64;

/**
 * 判断 MIME 是否在上传白名单内。
 *
 * @param mime MIME 字符串。
 * @returns 在白名单内时返回 true。
 */
export function isUploadImageMime(mime: string): mime is UploadImageMime {
  return (UPLOAD_IMAGE_MIMES as readonly string[]).includes(mime);
}

/** 读取 ISO BMFF `ftyp` 兼容品牌集合（前 64 字节内）。 */
function readIsoBrands(bytes: Uint8Array): string[] {
  if (bytes.length < 12) {
    return [];
  }
  const ascii = (start: number, length: number): string => {
    let value = '';
    for (let index = start; index < Math.min(start + length, bytes.length); index += 1) {
      value += String.fromCharCode(bytes[index] as number);
    }
    return value;
  };
  if (ascii(4, 4) !== 'ftyp') {
    return [];
  }
  const brands: string[] = [];
  const major = ascii(8, 4);
  if (/^[\t\n\r -~]{4}$/.test(major)) {
    brands.push(major);
  }
  // ISO BMFF：offset 12 为 4 字节 minor_version，兼容品牌从 offset 16 开始。
  for (let offset = 16; offset + 4 <= Math.min(bytes.length, SNIFF_BYTES); offset += 4) {
    const brand = ascii(offset, 4);
    if (/^[\t\n\r -~]{4}$/.test(brand)) {
      brands.push(brand);
    } else {
      break;
    }
  }
  return brands;
}

/**
 * 嗅探图片格式。
 *
 * @param bytes 文件头字节（至少前 64 字节，可更少）。
 * @returns 检测到的格式；未知返回 `unknown`。
 */
export function sniffImageFormat(bytes: Uint8Array): DetectedImageFormat {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  const brands = readIsoBrands(bytes);
  if (brands.length > 0) {
    const major = brands[0] as string;
    if (major === 'avif' || major === 'avis') {
      return 'avif';
    }
    if (major === 'heic' || major === 'heix') {
      return 'heic';
    }
    if (major === 'heif' || major === 'hevc' || major === 'hevx' || major === 'heim' || major === 'heis' || major === 'hevm' || major === 'hevs') {
      return 'heif';
    }
    // `mif1` 可能承载 HEIC：检查兼容品牌（首个兼容品牌位于 minor_version 之后的 offset 16）。
    if (major === 'mif1' && brands.slice(1).some((brand) => brand.startsWith('he') || brand === 'heic')) {
      return 'heic';
    }
  }
  return 'unknown';
}

/** 检测格式 → 期望 MIME。 */
const FORMAT_TO_MIME: Readonly<Record<Exclude<DetectedImageFormat, 'unknown'>, UploadImageMime | 'heic' | 'heif'>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic' as never,
  heif: 'image/heic' as never,
};

/**
 * 校验字节内容与声明 MIME 一致。
 *
 * @param declaredMime 客户端声明 MIME。
 * @param bytes 文件头字节。
 * @throws {@link import('./errors.js').MediaError} HEIC/HEIF → 415（明确提示转码）；
 *   未知格式或与声明不一致 → 415 `UNSUPPORTED_FORMAT`。
 */
export function assertBytesMatchMime(declaredMime: string, bytes: Uint8Array): void {
  const detected = sniffImageFormat(bytes);
  if (detected === 'heic' || detected === 'heif') {
    throw unsupportedFormat('HEIC/HEIF 暂不支持，请转换为 JPEG、PNG、WebP 或 AVIF 后重试');
  }
  if (detected === 'unknown') {
    throw unsupportedFormat('无法识别的图片格式，仅支持 JPEG、PNG、WebP、AVIF');
  }
  const expected = FORMAT_TO_MIME[detected];
  if (expected !== declaredMime) {
    throw unsupportedFormat(`文件内容与声明类型不一致（声明 ${declaredMime}，实际 ${expected}）`);
  }
}
