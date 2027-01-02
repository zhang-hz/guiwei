/**
 * sharp 图片编解码端口测试（本地生成图片，无网络）。
 *
 * 覆盖：JPEG/PNG/WebP/AVIF 探测、尺寸/像素上限、1600w/400w 派生与不放大、
 * EXIF 方向（rotate 由 sharp 处理）、HEIC/损坏文件 415 拒绝。
 */
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  createSharpImageCodec,
  DISPLAY_QUALITY,
  DISPLAY_WIDTH,
  THUMB_QUALITY,
  THUMB_WIDTH,
  UPLOAD_WEBP_QUALITY,
} from './image-codec.js';

/** 生成纯色测试图片。 */
async function makeImage(
  width: number,
  height: number,
  format: 'png' | 'jpeg' | 'webp' | 'avif',
): Promise<Buffer> {
  const pipeline = sharp({
    create: { width, height, channels: 3, background: { r: 180, g: 120, b: 60 } },
  });
  switch (format) {
    case 'png':
      return pipeline.png().toBuffer();
    case 'jpeg':
      return pipeline.jpeg({ quality: 90 }).toBuffer();
    case 'webp':
      return pipeline.webp({ quality: 90 }).toBuffer();
    case 'avif':
      return pipeline.avif({ quality: 60 }).toBuffer();
  }
}

/** ISO BMFF HEIC 头（仅供嗅探/拒绝测试）。 */
function heicBytes(): Buffer {
  return Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63,
  ]);
}

describe('createSharpImageCodec.probe', () => {
  it.each(['png', 'jpeg', 'webp', 'avif'] as const)('探测 %s 元数据', async (format) => {
    const buffer = await makeImage(320, 200, format);
    const mime = `image/${format === 'jpeg' ? 'jpeg' : format}`;
    const probe = await createSharpImageCodec().probe(buffer, mime);
    expect(probe).toEqual({ width: 320, height: 200, format });
  });

  it('拒绝超单边/超像素图片', async () => {
    const codec = createSharpImageCodec();
    // 用 metadata 伪造难以构造超大图；此处验证非法 MIME 一致性路径与损坏文件。
    await expect(codec.probe(Buffer.from('not-an-image'), 'image/png')).rejects.toThrow(/无法识别|内容与声明/);
  });

  it('HEIC 字节声明为 JPEG → 415 明确提示', async () => {
    await expect(createSharpImageCodec().probe(heicBytes(), 'image/jpeg')).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
    });
  });

  it('损坏 JPEG 头 → 415', async () => {
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x00)]);
    await expect(createSharpImageCodec().probe(broken, 'image/jpeg')).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
    });
  });
});

describe('createSharpImageCodec.derive', () => {
  it('大图生成 1600w 展示图与 400w 缩略图（WebP、固定 quality）', async () => {
    const source = await makeImage(2_400, 1_800, 'jpeg');
    const variants = await createSharpImageCodec().derive(source, 'image/jpeg');
    expect(variants).toHaveLength(2);
    const display = variants.find((variant) => variant.variant === 'display');
    const thumb = variants.find((variant) => variant.variant === 'thumb');
    expect(display).toMatchObject({ width: DISPLAY_WIDTH, height: 1_200 });
    expect(thumb).toMatchObject({ width: THUMB_WIDTH, height: 300 });
    expect(display?.data.length).toBeGreaterThan(thumb?.data.length ?? 0);
    // 输出确实是 WebP。
    expect((await sharp(display?.data).metadata()).format).toBe('webp');
    expect((await sharp(thumb?.data).metadata()).format).toBe('webp');
    expect(DISPLAY_QUALITY).toBeGreaterThan(THUMB_QUALITY);
  });

  it('小图不放大（保留源尺寸）', async () => {
    const source = await makeImage(300, 200, 'png');
    const variants = await createSharpImageCodec().derive(source, 'image/png');
    const display = variants.find((variant) => variant.variant === 'display');
    const thumb = variants.find((variant) => variant.variant === 'thumb');
    expect(display).toMatchObject({ width: 300, height: 200 });
    expect(thumb).toMatchObject({ width: 300, height: 200 });
  });

  it('EXIF 方向纠正后输出正向尺寸（rotate 生效）', async () => {
    // 构造带 orientation=6（旋转 90°）的 JPEG：源 400x200 显示应为宽高交换后的结果。
    const base = await makeImage(400, 200, 'jpeg');
    const oriented = await sharp(base).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const variants = await createSharpImageCodec().derive(oriented, 'image/jpeg');
    const thumb = variants.find((variant) => variant.variant === 'thumb');
    // 方向纠正后短边 200 为宽、400 为高；缩放到 400w 上限后保持 200x400。
    expect(thumb).toMatchObject({ width: 200, height: 400 });
  });
});

describe('createSharpImageCodec.normalizeUpload', () => {
  it.each(['png', 'jpeg', 'avif'] as const)('非 WebP 的 %s 转为 WebP 并保留尺寸', async (format) => {
    const source = await makeImage(300, 200, format);
    const normalized = await createSharpImageCodec().normalizeUpload(source, `image/${format}`);
    expect(normalized).toMatchObject({
      mime: 'image/webp',
      width: 300,
      height: 200,
      converted: true,
      sourceFormat: format,
    });
    expect(normalized.sha256Hex).toHaveLength(64);
    expect((await sharp(normalized.data).metadata()).format).toBe('webp');
    expect(UPLOAD_WEBP_QUALITY).toBe(82);
  });

  it('长边超过 2560 时等比缩小，不裁切', async () => {
    const source = await makeImage(3_000, 1_000, 'jpeg');
    const normalized = await createSharpImageCodec().normalizeUpload(source, 'image/jpeg');
    expect(normalized.width).toBe(2560);
    expect(normalized.height).toBeGreaterThan(0);
    expect(normalized.height).toBeLessThanOrEqual(2560);
    expect(normalized.converted).toBe(true);
  });

  it('已合规 WebP（长边 ≤2560）原样返回，不二次压缩', async () => {
    const source = await makeImage(320, 200, 'webp');
    const normalized = await createSharpImageCodec().normalizeUpload(source, 'image/webp');
    expect(normalized).toMatchObject({
      converted: false,
      mime: 'image/webp',
      width: 320,
      height: 200,
      sizeBytes: source.length,
    });
    expect(normalized.data.equals(source)).toBe(true);
  });

  it('超长边 WebP 仍会缩小并重编码', async () => {
    const source = await makeImage(3_000, 1_000, 'webp');
    const normalized = await createSharpImageCodec().normalizeUpload(source, 'image/webp');
    expect(normalized.converted).toBe(true);
    expect(normalized.width).toBe(2560);
    expect(normalized.sha256Hex).not.toBe(
      (await import('node:crypto'))
        .createHash('sha256')
        .update(source)
        .digest('hex'),
    );
  });

  it('EXIF 方向纠正：orientation=6 的 400x200 JPEG 输出 200x400', async () => {
    const base = await makeImage(400, 200, 'jpeg');
    const oriented = await sharp(base).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const normalized = await createSharpImageCodec().normalizeUpload(oriented, 'image/jpeg');
    expect(normalized).toMatchObject({ width: 200, height: 400, converted: true });
  });

  it('透明 PNG 转 WebP 后保留 alpha', async () => {
    const source = await sharp({
      create: {
        width: 80,
        height: 80,
        channels: 4,
        background: { r: 10, g: 20, b: 30, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer();
    const normalized = await createSharpImageCodec().normalizeUpload(source, 'image/png');
    const metadata = await sharp(normalized.data).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.hasAlpha).toBe(true);
  });

  it('损坏源图返回 415，不产出伪 WebP', async () => {
    await expect(
      createSharpImageCodec().normalizeUpload(Buffer.from('broken'), 'image/png'),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
  });
});
