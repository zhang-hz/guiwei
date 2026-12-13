import { describe, expect, it, vi } from "vitest";

import { MediaApiHttp } from "../datasource/http/discovery";
import { UploadClient, type UploadContentWriter } from "../upload/upload-client";
import { createHttpClient } from "./client";
import { subscribeGlobalWarnings } from "./warnings-bus";
import type { FetchLike } from "./types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** 上传成功响应带全局作用域警告时，complete 仍算成功，同时提示层收到该批警告。 */
describe("上传 complete 成功路径的 warnings", () => {
  it("完成上传后发布全局警告，任务仍进入 done", async () => {
    const warning = {
      code: "AI_DEGRADED",
      message: "缩略图派生已降级，稍后自动重试",
      fields: ["derivatives.status"],
    };
    const fetchImpl: FetchLike = async (url) => {
      if (url.endsWith("/media/uploads")) {
        return jsonResponse(
          {
            uploadId: "upl-1",
            mode: "api_stream",
            maxBytes: 20 * 1024 * 1024,
            expiresAt: "2026-11-10T00:10:00Z",
            contentUrl: "/api/v1/media/uploads/upl-1/content",
          },
          201,
        );
      }
      if (url.endsWith("/media/uploads/upl-1/complete")) {
        return jsonResponse(
          {
            fileId: "file-1",
            kind: "item_photo",
            state: "committed",
            derivativeJobId: null,
            derivatives: {
              displayFileId: null,
              thumbFileId: null,
              status: "queued",
            },
            warnings: [warning],
          },
          201,
        );
      }
      throw new Error(`未预期的请求：${url}`);
    };
    const writer: UploadContentWriter = { write: vi.fn(async () => undefined) };
    const http = createHttpClient({ fetchImpl });
    const upload = new UploadClient(new MediaApiHttp(http), writer);
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      const task = await upload.upload(
        {
          fileName: "photo.png",
          mime: "image/png",
          sizeBytes: 4,
          data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
        },
        { kind: "item_photo", localId: "local-1" },
      );

      expect(task.status).toBe("done");
      expect(task.fileId).toBe("file-1");
      expect(listener).toHaveBeenCalledOnce();
      expect(listener).toHaveBeenCalledWith({
        warnings: [warning],
        requestPath: "/media/uploads/upl-1/complete",
      });
    } finally {
      unsubscribe();
    }
  });
});
