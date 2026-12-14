/**
 * 模型库 HTTP 分组的环境级操作超时契约：
 * 整包上传不继承普通请求的默认总超时，导入应用/切换使用高于服务端事务预算的客户端等待。
 */
import { describe, expect, it } from "vitest";

import { createHttpClient } from "../../http/client";
import type { FetchLike } from "../../http/types";
import { ModelLibraryApiHttp } from "./model-library";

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

describe("模型库 HTTP 超时", () => {
  it("整包上传不受客户端默认总超时约束", async () => {
    const http = createHttpClient({
      fetchImpl: delayedJson(30, { manifest: { formatVersion: 1 } }),
      timeoutMs: 5,
    });
    const api = new ModelLibraryApiHttp(http);

    const result = await api.uploadReleasePackage(new Blob(["zip"]));

    expect(result.data).toEqual({ manifest: { formatVersion: 1 } });
  });

  it("导入应用等待服务端事务预算完成而不是在 10 秒处中止", async () => {
    const http = createHttpClient({
      fetchImpl: delayedJson(30, { applied: true, manifestDigest: "sha256:" + "0".repeat(64) }),
      timeoutMs: 5,
    });
    const api = new ModelLibraryApiHttp(http);

    const result = await api.applyReleaseImport({
      manifest: {} as never,
      planDigest: "sha256:" + "0".repeat(64),
    });

    expect(result.data.applied).toBe(true);
  });
});
