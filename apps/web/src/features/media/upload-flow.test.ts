import { afterEach, describe, expect, it, vi } from "vitest";

import type { MediaApi } from "../../data/index";
import { createPhotoUploader } from "./upload-flow";

/** 最小照片文件（预检只看文件名/MIME/大小）。 */
function photoFile() {
  return new File(["png"], "item.png", { type: "image/png" });
}

/** 假媒体端点：会话创建成功，内容写入由 writer 控制。 */
function fakeMedia(): MediaApi {
  return {
    createUpload: vi.fn(async () => ({
      data: { uploadId: "up_1", contentUrl: "/api/v1/media/uploads/up_1/content" },
      etag: null,
      replayed: false,
    })),
    completeUpload: vi.fn(async () => ({
      data: { fileId: "fil_1", kind: "item_photo", state: "committed" },
      etag: null,
      replayed: false,
    })),
    abortUpload: vi.fn(async () => ({ data: undefined, etag: null, replayed: false })),
  } as unknown as MediaApi;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("照片上传编排", () => {
  it("内容写入挂起时按超时失败，保留可续传会话", async () => {
    const media = fakeMedia();
    const writer = {
      write: ({ signal }: { signal?: AbortSignal }) =>
        new Promise<void>((_resolve, reject) => {
          const abort = () => reject(new DOMException("上传已取消", "AbortError"));
          if (signal?.aborted) {
            abort();
            return;
          }
          signal?.addEventListener("abort", abort);
        }),
    };
    const uploader = createPhotoUploader(media, writer);
    const result = await uploader.upload(photoFile(), { timeoutMs: 20 });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.canceled).toBe(false);
    expect(result.error.code).toBe("UPLOAD_TIMEOUT");
    expect(result.error.message).toContain("上传超时");
    expect(result.task.status).toBe("failed");
    expect(result.task.uploadId).toBe("up_1");
    expect(result.task.contentUrl).toContain("up_1");
  });

  it("内容写入持续有进度时按无进度超时判断，不因总时长超过阈值而失败", async () => {
    const media = fakeMedia();
    const writer = {
      write: ({
        onProgress,
        signal,
      }: {
        onProgress?: (receivedBytes: number) => void;
        signal?: AbortSignal;
      }) =>
        new Promise<void>((resolve, reject) => {
          let sent = 0;
          const interval = setInterval(() => {
            sent += 1;
            onProgress?.(sent);
            if (sent === 15) {
              clearInterval(interval);
              resolve();
            }
          }, 5);
          signal?.addEventListener(
            "abort",
            () => {
              clearInterval(interval);
              reject(new DOMException("上传已取消", "AbortError"));
            },
            { once: true },
          );
        }),
    };
    const uploader = createPhotoUploader(media, writer);
    const result = await uploader.upload(photoFile(), { timeoutMs: 50 });

    expect(result.ok).toBe(true);
  });

  it("外部取消仍按 canceled 返回，不冒充超时失败", async () => {
    const media = fakeMedia();
    const controller = new AbortController();
    const writer = {
      write: ({ signal }: { signal?: AbortSignal }) =>
        new Promise<void>((_resolve, reject) => {
          const abort = () => reject(new DOMException("上传已取消", "AbortError"));
          if (signal?.aborted) {
            abort();
            return;
          }
          signal?.addEventListener("abort", abort);
        }),
    };
    const uploader = createPhotoUploader(media, writer);
    const pending = uploader.upload(photoFile(), { signal: controller.signal });
    setTimeout(() => controller.abort(), 0);
    const result = await pending;

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.canceled).toBe(true);
    expect(result.error.code).not.toBe("UPLOAD_TIMEOUT");
  });
});
