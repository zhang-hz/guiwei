/// <reference types="node" />
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { afterAll, describe, expect, it, vi } from "vitest";

/**
 * zxing-wasm 本地 WASM 失败路径。
 *
 * 单独成文件以使用干净的模块实例：成功路径会缓存运行时，无法在同一实例验证失败后
 * 清空缓存并重试的行为。
 */
const require = createRequire(import.meta.url);
const readerWasm = readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("zxing-wasm 本地 WASM 加载失败", () => {
  it("资产获取失败时返回 null 且不访问外部 CDN，下一次扫码可重试", async () => {
    vi.resetModules();
    let calls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      calls += 1;
      const url = String(input);
      expect(url).toContain("zxing_reader");
      expect(url).not.toMatch(/jsdelivr|fastly/iu);
      if (calls === 1) return new Response(null, { status: 503 });
      return new Response(new Uint8Array(readerWasm), {
        status: 200,
        headers: { "Content-Type": "application/wasm" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { createZxingQrDecoder } = await import("./barcode-decoder");
    await expect(createZxingQrDecoder()).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const decoder = await createZxingQrDecoder();
    expect(decoder).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 20000);
});
