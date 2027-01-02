/**
 * 浏览器端新上传图片规范化：解码 → 长边等比缩到 ≤2560 → WebP q0.82。
 *
 * 职责：所有客户端图片上传（物品照片、房间/柜体封面、头像、模型参考图）在上传会话创建前
 * 统一转换为 WebP，减少流量与存储；已合规 WebP 原样通过，避免二次压缩。
 *
 * 边界：
 * - 不裁切图片（相机 1:1 裁切由 `features/media/live-camera` 在上传前完成）；
 * - 不处理条码商品图（由服务端下载并归档，不经客户端）；
 * - 不决定上传协议（由 UploadClient / reference-upload 编排）；
 * - 浏览器不支持 WebP 编码、解码失败或非图片时返回原文件并标记原因，由服务端最终保证 WebP；
 *   不把原 JPEG 伪装成 WebP。
 *
 * 依赖方向：`@guiwei/shared` 的格式/尺寸/质量常量与文件名归一；被 `UploadClient` 与参考图
 * 上传器使用；不依赖 React、页面或平台壳层。
 *
 * 关键不变量：
 * - 输出文件 MIME 必须是 `image/webp`，文件名以 `.webp` 结尾；否则不修改原文件；
 * - `createImageBitmap`/`<img>` 解码应用浏览器 EXIF 方向，画布输出不再保留元数据；
 * - 解码/编码失败返回原始文件（converted=false），上传继续由服务端规范化，不静默成功为 WebP。
 */
import {
  toWebpFileName,
  UPLOAD_IMAGE_MAX_EDGE,
  UPLOAD_IMAGE_WEBP_QUALITY,
  UPLOAD_MIME_TYPES,
} from '@guiwei/shared';

/** 规范化结果：始终返回可上传文件，并标记是否实际转换。 */
export interface PreparedUploadImage {
  /** 准备上传的文件；转换成功时为 WebP，否则为原文件。 */
  readonly file: File;
  /** 是否发生了客户端 WebP 重编码。 */
  readonly converted: boolean;
  /** 未转换原因（converted=false 时有意义；不进入用户可见文案）。 */
  readonly reason?:
    | 'already_compliant'
    | 'not_image'
    | 'unsupported_environment'
    | 'decode_failed'
    | 'unsupported_encoding'
    | 'encode_failed';
}

/** 已解码的图片源。 */
export interface DecodedUploadImage {
  /** 可绘制到画布的来源。 */
  readonly source: CanvasImageSource;
  /** 原始宽（像素，方向已纠正）。 */
  readonly width: number;
  /** 原始高（像素，方向已纠正）。 */
  readonly height: number;
  /** 释放 ImageBitmap 或 object URL。 */
  readonly release?: () => void;
}

/** 画布最小结构（测试可注入假实现）。 */
export interface UploadCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): {
    drawImage(
      image: CanvasImageSource,
      sx: number,
      sy: number,
      sw: number,
      sh: number,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
    ): void;
  } | null;
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void;
}

/** 图片规范化选项（测试可注入解码/画布）。 */
export interface NormalizeUploadImageOptions {
  /** 长边上限（像素）；默认共享 2560。 */
  readonly maxEdge?: number;
  /** WebP 质量（0–1）；默认共享 0.82。 */
  readonly quality?: number;
  /** 解码器（测试注入）。 */
  readonly loadImage?: (file: Blob) => Promise<DecodedUploadImage | null>;
  /** 画布工厂（测试注入）。 */
  readonly createCanvas?: () => UploadCanvasLike;
}

/** 浏览器图片解码器；优先 createImageBitmap，失败回退 `<img>` + object URL。 */
async function loadBrowserUploadImage(file: Blob): Promise<DecodedUploadImage | null> {
  const createBitmap = (
    globalThis as { createImageBitmap?: (value: Blob) => Promise<ImageBitmap> }
  ).createImageBitmap;
  if (typeof createBitmap === 'function') {
    try {
      const bitmap = await createBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Safari 部分版本对 HEIC/大图 createImageBitmap 失败，继续走 <img>。
    }
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined') return null;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('image load failed'));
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

/** 浏览器画布工厂。 */
function createBrowserUploadCanvas(): UploadCanvasLike {
  if (typeof document === 'undefined') {
    throw new Error('当前环境无法生成图片画布');
  }
  return document.createElement('canvas') as unknown as UploadCanvasLike;
}

/** 图片类型是否在上传白名单内。 */
function isUploadImageType(type: string): boolean {
  return (UPLOAD_MIME_TYPES as readonly string[]).includes(type.toLowerCase());
}

/**
 * 把新上传图片规范化为 WebP。
 *
 * @param file 用户选择的文件（已由相机路径裁切或相册原图）。
 * @param options 尺寸/质量/解码/画布覆盖（测试）。
 * @returns 可上传文件与转换结果；不会抛出解码/编码错误，失败时返回原文件。
 */
export async function normalizeUploadImage(
  file: File,
  options: NormalizeUploadImageOptions = {},
): Promise<PreparedUploadImage> {
  const mime = file.type.toLowerCase();
  if (!isUploadImageType(mime)) {
    return { file, converted: false, reason: 'not_image' };
  }
  const maxEdge = options.maxEdge ?? UPLOAD_IMAGE_MAX_EDGE;
  const quality = options.quality ?? UPLOAD_IMAGE_WEBP_QUALITY;
  const loadImage = options.loadImage ?? loadBrowserUploadImage;
  if (
    typeof loadImage !== 'function' ||
    (options.createCanvas === undefined &&
      typeof document === 'undefined' &&
      typeof (globalThis as { createImageBitmap?: unknown }).createImageBitmap !== 'function')
  ) {
    return { file, converted: false, reason: 'unsupported_environment' };
  }
  const image = await loadImage(file).catch(() => null);
  if (image === null || image.width <= 0 || image.height <= 0) {
    return { file, converted: false, reason: 'decode_failed' };
  }
  try {
    if (mime === 'image/webp' && image.width <= maxEdge && image.height <= maxEdge) {
      return { file, converted: false, reason: 'already_compliant' };
    }
    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const createCanvas = options.createCanvas ?? createBrowserUploadCanvas;
    const canvas = createCanvas();
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      return { file, converted: false, reason: 'unsupported_environment' };
    }
    context.drawImage(image.source, 0, 0, image.width, image.height, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((value) => resolve(value), 'image/webp', quality);
    });
    if (blob === null) {
      return { file, converted: false, reason: 'encode_failed' };
    }
    if (blob.type.toLowerCase() !== 'image/webp') {
      // 部分浏览器把不支持的 WebP 编码静默退化为 PNG；明确交给服务端，不伪装成 WebP。
      return { file, converted: false, reason: 'unsupported_encoding' };
    }
    const name = toWebpFileName(file.name) || 'image.webp';
    return {
      file: new File([blob], name, {
        type: 'image/webp',
        lastModified: file.lastModified,
      }),
      converted: true,
    };
  } catch {
    return { file, converted: false, reason: 'encode_failed' };
  } finally {
    image.release?.();
  }
}
