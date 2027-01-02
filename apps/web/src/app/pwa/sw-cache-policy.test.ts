/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Service Worker 静态缓存策略的源码契约。
 *
 * 扫码 WASM 是二维码回退在本机执行的运行时；它不随首屏预载，首次扫码才到达。
 * Service Worker 必须在跨源放行之前按 `/assets/wasm/*.wasm` 做 cache-first 缓存，
 * 否则站点 CDN 上的 WASM 只依赖浏览器 HTTP 缓存，离线扫码不可靠。
 */
const SW_PATH = resolve(import.meta.dirname, "../../..", "public", "sw.js");
const SW_SOURCE = readFileSync(SW_PATH, "utf8");

describe("Service Worker 扫码 WASM 缓存", () => {
  it("在跨源放行之前按 /assets/wasm/*.wasm 缓存优先", () => {
    expect(SW_SOURCE).toContain('const CACHE_VERSION = "v4"');
    expect(SW_SOURCE).toContain(
      'return pathname.includes("/assets/wasm/") && pathname.endsWith(".wasm");',
    );
    const wasmCacheRule = SW_SOURCE.indexOf("if (isScanWasm(url.pathname))");
    const crossOriginBypass = SW_SOURCE.indexOf("if (url.origin !== self.location.origin) return;");
    expect(wasmCacheRule).toBeGreaterThan(-1);
    expect(crossOriginBypass).toBeGreaterThan(wasmCacheRule);
  });
});
