/**
 * 二进制帧编解码单元测试（不启动浏览器）。
 *
 * 运行：`pnpm exec vitest run apps/renderer/src/protocol.test.ts`
 */

import { CLAY_KIT_VERSION } from "@guiwei/clay-kit";
import { describe, expect, it } from "vitest";

import { buildImageMetas, decodeFrame, encodeFrame, RendererError, sha256Hex } from "./protocol.js";

describe("renderer protocol frame", () => {
  it("round-trips receipt and image buffers", () => {
    const hero = Buffer.from("hero-webp-bytes");
    const thumb = Buffer.from("thumb-webp-bytes");
    const images = buildImageMetas([
      { name: "hero", buffer: hero, width: 1024, height: 1024 },
      { name: "thumb", buffer: thumb, width: 512, height: 512 },
    ]);
    expect(images.map((image) => image.offset)).toEqual([0, hero.byteLength]);
    expect(images[0]?.sha256).toBe(sha256Hex(hero));

    const frame = encodeFrame(
      {
        schemaVersion: 1,
        requestId: "test",
        irHash: "abc",
        versions: {
          kitVersion: CLAY_KIT_VERSION,
          irVersion: 2,
          presetVersion: "clay-preset/1",
          viewSetVersion: "viewset/3",
          rendererVersion: "clay-three/2+three/0.187.0",
        },
        platform: "win32-x64",
        renderMs: 1,
        images,
        stats: null,
      },
      new Map([
        ["hero", hero],
        ["thumb", thumb],
      ]),
    );
    const decoded = decodeFrame(frame);
    expect(decoded.receipt.requestId).toBe("test");
    expect(decoded.receipt.images).toHaveLength(2);
    expect(decoded.buffers.get("hero")?.equals(hero)).toBe(true);
    expect(decoded.buffers.get("thumb")?.equals(thumb)).toBe(true);
  });

  it("rejects a truncated frame", () => {
    expect(() => decodeFrame(Buffer.from([1, 2, 3]))).toThrow();
  });

  it("carries retryable/status semantics on RendererError", () => {
    const error = new RendererError(503, "RENDER_QUEUE_FULL", "busy", true);
    expect(error.status).toBe(503);
    expect(error.code).toBe("RENDER_QUEUE_FULL");
    expect(error.retryable).toBe(true);
  });
});
