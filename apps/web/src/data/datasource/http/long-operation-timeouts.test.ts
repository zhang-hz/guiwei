/**
 * 导入与媒体上传完成等长操作的客户端默认超时：
 * 不应继承普通请求的 10 秒默认值，避免服务端尚未完成时被浏览器中止。
 */
import { describe, expect, it } from "vitest";

import { createHttpClient } from "../../http/client";
import type { FetchLike } from "../../http/types";
import { MediaApiHttp } from "./discovery";
import { AdminApiHttp } from "./system";

/** 固定延迟后返回 JSON 的 fetch 替身。 */
function delayedJson(delayMs: number, body: unknown): FetchLike {
  return async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
}

describe("长操作客户端默认超时", () => {
  it("CSV 导入预览与应用不被普通请求短超时中止", async () => {
    const http = createHttpClient({
      fetchImpl: delayedJson(30, { items: [] }),
      timeoutMs: 5,
    });
    const admin = new AdminApiHttp(http);

    const preview = await admin.previewImport({ fileId: "file-1" });
    const applied = await admin.applyImport({ fileId: "file-1", contentHash: "hash" });

    expect(preview.data).toEqual({ items: [] });
    expect(applied.data).toEqual({ items: [] });
  });

  it("媒体上传完成请求不被普通请求短超时中止", async () => {
    const http = createHttpClient({
      fetchImpl: delayedJson(30, { fileId: "file-1" }),
      timeoutMs: 5,
    });
    const media = new MediaApiHttp(http);

    const completed = await media.completeUpload("upload-1", { sha256: "0".repeat(64) });

    expect(completed.data).toEqual({ fileId: "file-1" });
  });
});
