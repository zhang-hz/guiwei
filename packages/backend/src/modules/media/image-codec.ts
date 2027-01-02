/**
 * 图片解码与派生端口：sharp 实现（ADR-158 批准依赖）。
 *
 * 职责：为上传完成校验（可解码性/尺寸）、新上传用户图片的 WebP 规范化与 `media.thumbnail`
 * 任务（1600w 展示图 / 400w 缩略图）提供统一端口；尺寸与 quality 显式常量，不静默降质；
 * EXIF 方向自动纠正、元数据默认剔除。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.8、§6.10；
 * `docs/architecture/backend/media-and-models.md` §5；ADR-158（HEIC 首版不支持）。
 *
 * 约束：只接受白名单格式；解码像素上限与单边上限防解压炸弹；输出固定 WebP 与显式 quality；
 * 不放大图片（不把 400w 源强行放大到 1600w）；新上传规范化不裁切、不放大，已合规 WebP
 * （长边 ≤2560）原样保留，避免二次压缩。
 */
import { createHash } from 'node:crypto';

import {
  UPLOAD_IMAGE_MAX_EDGE,
  UPLOAD_IMAGE_OUTPUT_MIME,
  UPLOAD_IMAGE_WEBP_QUALITY,
} from '@guiwei/shared';
import sharp from 'sharp';

import { unsupportedFormat } from './errors.js';
import { assertBytesMatchMime } from './image-sniff.js';

/** 展示图目标宽度（像素）；详情/审查使用。 */
export const DISPLAY_WIDTH = 1_600;

/** 展示图 WebP quality（显式，禁止静默降质）。 */
export const DISPLAY_QUALITY = 82;

/** 缩略图目标宽度（像素）；卡片/列表使用。 */
export const THUMB_WIDTH = 400;

/** 缩略图 WebP quality（显式）。 */
export const THUMB_QUALITY = 80;

/** 新上传图片长边上限（像素）；与共享契约一致。 */
export const UPLOAD_MAX_EDGE = UPLOAD_IMAGE_MAX_EDGE;

/** 新上传图片 WebP quality（sharp 1–100 口径，由共享 0–1 常量换算）。 */
export const UPLOAD_WEBP_QUALITY = Math.round(UPLOAD_IMAGE_WEBP_QUALITY * 100);

/** 单图最大像素数（防解压炸弹）；与数据契约 60MP 上限一致。 */
export const MAX_IMAGE_PIXELS = 60_000_000;

/** 单边最大像素。 */
export const MAX_IMAGE_EDGE = 12_000;

/** 图片探测结果。 */
export interface ImageProbe {
  /** 宽（像素，EXIF 方向纠正前的原始像素尺寸）。 */
  readonly width: number;
  /** 高。 */
  readonly height: number;
  /** 格式。 */
  readonly format: 'jpeg' | 'png' | 'webp' | 'avif';
}

/** 派生图片。 */
export interface DerivedImage {
  /** 变体标识。 */
  readonly variant: 'display' | 'thumb';
  /** 输出字节（WebP）。 */
  readonly data: Buffer;
  /** 输出宽（像素）。 */
  readonly width: number;
  /** 输出高（像素）。 */
  readonly height: number;
}

/** 新上传图片的服务端规范化结果。 */
export interface NormalizedUploadImage {
  /** 最终入库字节；已合规 WebP 时为原始字节。 */
  readonly data: Buffer;
  /** 最终 MIME（固定 `image/webp`）。 */
  readonly mime: typeof UPLOAD_IMAGE_OUTPUT_MIME;
  /** 最终像素宽（方向纠正后）。 */
  readonly width: number;
  /** 最终像素高（方向纠正后）。 */
  readonly height: number;
  /** 最终字节 sha256（64 位小写十六进制）。 */
  readonly sha256Hex: string;
  /** 最终字节数。 */
  readonly sizeBytes: number;
  /** 是否发生重编码；false 表示源文件已是合规 WebP，字节未变。 */
  readonly converted: boolean;
  /** 源图片格式。 */
  readonly sourceFormat: ImageProbe['format'];
  /** 源声明 MIME。 */
  readonly sourceMime: string;
  /** 源宽（方向纠正前）。 */
  readonly sourceWidth: number;
  /** 源高（方向纠正前）。 */
  readonly sourceHeight: number;
}

/** 新上传图片规范化选项。 */
export interface NormalizeUploadImageOptions {
  /**
   * WebP effort（0–6）；缺省 4。
   *
   * @remarks 仅用于跨家庭内容摘要冲突时产生不同字节的等价编码；质量与尺寸不变。
   */
  readonly effort?: number;
}

/** 图片处理端口；测试可替换为确定性假实现。 */
export interface ImageCodec {
  /**
   * 读取图片元数据并校验可解码/尺寸上限。
   *
   * @param buffer 完整图片字节。
   * @param declaredMime 声明 MIME（先做魔数一致性校验）。
   * @returns 图片元数据。
   * @throws {@link import('./errors.js').MediaError} 格式不支持/损坏/超尺寸/像素超限。
   */
  probe(buffer: Buffer, declaredMime: string): Promise<ImageProbe>;
  /**
   * 生成展示图与缩略图（自动 EXIF 方向、去元数据、不放大、固定 quality）。
   *
   * @param buffer 完整源图片字节。
   * @param declaredMime 声明 MIME。
   * @returns 两个变体。
   * @throws {@link import('./errors.js').MediaError} 解码失败时抛出。
   */
  derive(buffer: Buffer, declaredMime: string): Promise<readonly DerivedImage[]>;
  /**
   * 把新上传用户图片规范化为 WebP（质量 82、长边 ≤2560、不裁切、去元数据/按 EXIF 方向纠正）。
   *
   * @param buffer 完整源图片字节。
   * @param declaredMime 声明 MIME（先做魔数/解码校验）。
   * @param options 可选编码 effort（冲突退避用）。
   * @returns 最终内容、摘要与尺寸；源已是合规 WebP 时 `converted=false` 且字节原样返回。
   * @throws {@link import('./errors.js').MediaError} 格式不支持/损坏/超尺寸/像素超限。
   */
  normalizeUpload(
    buffer: Buffer,
    declaredMime: string,
    options?: NormalizeUploadImageOptions,
  ): Promise<NormalizedUploadImage>;
}

/** 校验探测到的尺寸在允许范围。 */
function assertDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw unsupportedFormat('图片尺寸非法，无法处理');
  }
  if (width > MAX_IMAGE_EDGE || height > MAX_IMAGE_EDGE) {
    throw unsupportedFormat(`图片单边超过 ${MAX_IMAGE_EDGE} 像素上限`);
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw unsupportedFormat(`图片像素总数超过 ${MAX_IMAGE_PIXELS} 上限`);
  }
}

/** 计算字节 sha256（小写十六进制）。 */
function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** 源图片是否已经是满足新上传口径的 WebP（无需重编码）。 */
function isCompliantWebp(probe: ImageProbe): boolean {
  return (
    probe.format === 'webp' &&
    probe.width <= UPLOAD_MAX_EDGE &&
    probe.height <= UPLOAD_MAX_EDGE
  );
}

/**
 * 创建 sharp 图片编解码器。
 *
 * @returns 生产用 {@link ImageCodec}；sharp 版本由 lockfile 固定，派生资产可重建。
 */
export function createSharpImageCodec(): ImageCodec {
  return {
    async probe(buffer, declaredMime) {
      assertBytesMatchMime(declaredMime, buffer.subarray(0, 64));
      let metadata: { format?: string; width?: number; height?: number };
      try {
        metadata = (await sharp(buffer, {
          limitInputPixels: MAX_IMAGE_PIXELS,
          failOn: 'error',
        }).metadata()) as { format?: string; width?: number; height?: number };
      } catch {
        throw unsupportedFormat('图片无法解码或已损坏，请换一张图片');
      }
      if (metadata.format === 'heif') {
        // sharp/libvips 将 AVIF 与 HEIC 统一报告为 heif；魔数已区分，按声明 MIME 收敛。
        if (declaredMime !== 'image/avif') {
          throw unsupportedFormat('HEIC/HEIF 暂不支持，请转换为 JPEG、PNG、WebP 或 AVIF 后重试');
        }
      }
      const rawFormat = metadata.format === 'heif' ? 'avif' : metadata.format;
      const format = rawFormat;
      if (format !== 'jpeg' && format !== 'png' && format !== 'webp' && format !== 'avif') {
        throw unsupportedFormat('不支持的图片格式，仅支持 JPEG、PNG、WebP、AVIF');
      }
      const width = metadata.width ?? 0;
      const height = metadata.height ?? 0;
      assertDimensions(width, height);
      // 强制完整解码一次，确保畸形图片在完成阶段即失败（而不是排队后才发现）。
      try {
        await sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' })
          .resize(8, 8, { fit: 'inside', withoutEnlargement: true })
          .toBuffer();
      } catch {
        throw unsupportedFormat('图片解码失败（文件可能已损坏）');
      }
      return { width, height, format };
    },
    async derive(buffer, declaredMime) {
      assertBytesMatchMime(declaredMime, buffer.subarray(0, 64));
      const variants: { variant: 'display' | 'thumb'; width: number; quality: number }[] = [
        { variant: 'display', width: DISPLAY_WIDTH, quality: DISPLAY_QUALITY },
        { variant: 'thumb', width: THUMB_WIDTH, quality: THUMB_QUALITY },
      ];
      const results: DerivedImage[] = [];
      for (const variant of variants) {
        try {
          const output = await sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' })
            .rotate()
            .resize({ width: variant.width, withoutEnlargement: true })
            .webp({ quality: variant.quality, effort: 4 })
            .toBuffer({ resolveWithObject: true });
          assertDimensions(output.info.width, output.info.height);
          results.push({
            variant: variant.variant,
            data: output.data,
            width: output.info.width,
            height: output.info.height,
          });
        } catch (error: unknown) {
          if (error instanceof Error && error.name === 'MediaError') {
            throw error;
          }
          throw unsupportedFormat('图片派生处理失败（文件可能已损坏）');
        }
      }
      return results;
    },
    async normalizeUpload(buffer, declaredMime, options = {}) {
      const probe = await this.probe(buffer, declaredMime);
      if (isCompliantWebp(probe)) {
        return {
          data: buffer,
          mime: 'image/webp',
          width: probe.width,
          height: probe.height,
          sha256Hex: sha256Hex(buffer),
          sizeBytes: buffer.length,
          converted: false,
          sourceFormat: probe.format,
          sourceMime: declaredMime,
          sourceWidth: probe.width,
          sourceHeight: probe.height,
        };
      }
      try {
        const output = await sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' })
          .rotate()
          .resize({
            width: UPLOAD_MAX_EDGE,
            height: UPLOAD_MAX_EDGE,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality: UPLOAD_WEBP_QUALITY, effort: options.effort ?? 4 })
          .toBuffer({ resolveWithObject: true });
        assertDimensions(output.info.width, output.info.height);
        return {
          data: output.data,
          mime: 'image/webp',
          width: output.info.width,
          height: output.info.height,
          sha256Hex: sha256Hex(output.data),
          sizeBytes: output.data.length,
          converted: true,
          sourceFormat: probe.format,
          sourceMime: declaredMime,
          sourceWidth: probe.width,
          sourceHeight: probe.height,
        };
      } catch (error: unknown) {
        if (error instanceof Error && error.name === 'MediaError') {
          throw error;
        }
        throw unsupportedFormat('图片规范化处理失败（文件可能已损坏）');
      }
    },
  };
}
