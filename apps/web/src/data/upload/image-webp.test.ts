/**
 * 浏览器端上传图片 WebP 规范化测试（纯数据层，注入解码器/画布，不触网）。
 *
 * 覆盖：等比缩放与 2560 长边、已合规 WebP 原样通过、WebP 编码不可用时不伪装、
 * 解码失败与非图片回退原文件。
 */
import { describe, expect, it, vi } from "vitest";

import { normalizeUploadImage, type UploadCanvasLike } from "./image-webp";

/** 假画布：记录绘制参数与编码类型，按需返回 WebP 或退化为 PNG。 */
function fakeCanvas(options: { webpSupported?: boolean } = {}) {
  const drawImage = vi.fn();
  const encodes: Array<{ type?: string; quality?: number }> = [];
  const canvas: UploadCanvasLike = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toBlob: (callback, type, quality) => {
      encodes.push({ type, quality });
      callback(
        new Blob(["encoded"], {
          type: options.webpSupported === false ? "image/png" : (type ?? "image/jpeg"),
        }),
      );
    },
  };
  return { canvas, drawImage, encodes };
}

describe("normalizeUploadImage", () => {
  it("非 WebP 等比缩到长边 2560 并输出 WebP", async () => {
    const { canvas, drawImage, encodes } = fakeCanvas();
    const file = new File(["jpeg"], "IMG_1234.JPG", { type: "image/jpeg" });
    const result = await normalizeUploadImage(file, {
      loadImage: async () => ({ source: {} as CanvasImageSource, width: 4_000, height: 3_000 }),
      createCanvas: () => canvas,
    });
    expect(result.converted).toBe(true);
    expect(result.file.type).toBe("image/webp");
    expect(result.file.name).toBe("IMG_1234.webp");
    expect(canvas.width).toBe(2560);
    expect(canvas.height).toBe(1920);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 4_000, 3_000, 0, 0, 2560, 1920);
    expect(encodes).toEqual([{ type: "image/webp", quality: expect.any(Number) }]);
  });

  it("相册图片不裁切：非正方形按长边缩放", async () => {
    const { canvas } = fakeCanvas();
    const file = new File(["png"], "album.png", { type: "image/png" });
    const result = await normalizeUploadImage(file, {
      loadImage: async () => ({ source: {} as CanvasImageSource, width: 1_000, height: 3_000 }),
      createCanvas: () => canvas,
    });
    expect(result.converted).toBe(true);
    expect(canvas.width).toBe(853);
    expect(canvas.height).toBe(2560);
  });

  it("已合规 WebP 原样通过，不重编码", async () => {
    const { canvas, encodes } = fakeCanvas();
    const file = new File(["webp"], "already.webp", { type: "image/webp" });
    const result = await normalizeUploadImage(file, {
      loadImage: async () => ({ source: {} as CanvasImageSource, width: 1_200, height: 800 }),
      createCanvas: () => canvas,
    });
    expect(result).toMatchObject({
      converted: false,
      reason: "already_compliant",
    });
    expect(result.file).toBe(file);
    expect(encodes).toHaveLength(0);
  });

  it("WebP 编码不可用（浏览器返回 PNG）时保留原文件并明确降级", async () => {
    const { canvas } = fakeCanvas({ webpSupported: false });
    const file = new File(["jpeg"], "photo.jpg", { type: "image/jpeg" });
    const result = await normalizeUploadImage(file, {
      loadImage: async () => ({ source: {} as CanvasImageSource, width: 400, height: 300 }),
      createCanvas: () => canvas,
    });
    expect(result).toMatchObject({ converted: false, reason: "unsupported_encoding" });
    expect(result.file).toBe(file);
  });

  it("解码失败与非图片回退原文件", async () => {
    const jpeg = new File(["broken"], "broken.jpg", { type: "image/jpeg" });
    const failed = await normalizeUploadImage(jpeg, {
      loadImage: async () => null,
      createCanvas: () => fakeCanvas().canvas,
    });
    expect(failed).toMatchObject({ converted: false, reason: "decode_failed" });
    expect(failed.file).toBe(jpeg);

    const pdf = new File(["pdf"], "doc.pdf", { type: "application/pdf" });
    const loadImage = vi.fn(async () => null);
    const notImage = await normalizeUploadImage(pdf, { loadImage });
    expect(notImage).toMatchObject({ converted: false, reason: "not_image" });
    expect(loadImage).not.toHaveBeenCalled();
  });

  it("无浏览器解码/画布环境时回退原文件（服务端兜底）", async () => {
    const file = new File(["jpeg"], "photo.jpg", { type: "image/jpeg" });
    const result = await normalizeUploadImage(file);
    expect(result.converted).toBe(false);
    expect(result.file).toBe(file);
  });
});
