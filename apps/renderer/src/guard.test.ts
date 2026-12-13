/**
 * 渲染服务输入预算、网络白名单与输出校验单元测试。
 *
 * 职责：验证超深/超长/超节点请求被拒绝，deadline 被收紧，页面运行时只允许本地协议，
 * 以及 WebP 类型/尺寸/体积/哈希异常的输出被拒绝。
 *
 * 边界：不启动 WebKit、不启动 HTTP 服务、不访问网络；只测纯函数与合成二进制。
 *
 * 依赖方向：vitest + guard/protocol；不依赖 service/main。
 */
import { describe, expect, it } from "vitest";

import {
  RENDER_INPUT_LIMITS,
  RenderInputBudgetError,
  assertRenderInputBudget,
  assertRenderOutput,
  clampRenderDeadline,
  isAllowedRuntimeUrl,
  isWebpBuffer,
} from "./guard.js";
import { buildImageMetas, encodeFrame } from "./protocol.js";

/** 构造一个带 WebP 头的合成 buffer。 */
function webp(payload = "VP8 data"): Buffer {
  const body = Buffer.from(payload, "ascii");
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.byteLength, 0);
  return Buffer.concat([Buffer.from("RIFF", "ascii"), size, Buffer.from("WEBP", "ascii"), body]);
}

/** 构造 1024 尺寸 hero 的合法回执图片。 */
function heroImages(buffer: Buffer) {
  return buildImageMetas([{ name: "hero", buffer, width: 1024, height: 1024 }]);
}

describe("渲染输入预算", () => {
  it("接受符合预算的对象", () => {
    expect(() => assertRenderInputBudget({ ir: { format: "guiwei.clay.scene" }, views: ["hero"] })).not.toThrow();
  });

  it("拒绝非对象、超长字符串、超长数组与超深嵌套", () => {
    expect(() => assertRenderInputBudget(null)).toThrow(RenderInputBudgetError);
    expect(() => assertRenderInputBudget([])).toThrow(RenderInputBudgetError);
    expect(() => assertRenderInputBudget({ value: "x".repeat(RENDER_INPUT_LIMITS.maxStringLength + 1) })).toThrow(
      RenderInputBudgetError,
    );
    expect(() =>
      assertRenderInputBudget({ value: Array.from({ length: RENDER_INPUT_LIMITS.maxArrayLength + 1 }, () => 1) }),
    ).toThrow(RenderInputBudgetError);
    let deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let index = 0; index < RENDER_INPUT_LIMITS.maxDepth + 2; index += 1) {
      const next: Record<string, unknown> = {};
      cursor["child"] = next;
      cursor = next;
    }
    expect(() => assertRenderInputBudget(deep)).toThrow(RenderInputBudgetError);
  });

  it("deadline 被限制在配置与全局上界内", () => {
    expect(clampRenderDeadline(undefined, 240_000)).toBe(240_000);
    expect(clampRenderDeadline(10, 240_000)).toBe(RENDER_INPUT_LIMITS.minDeadlineMs);
    expect(clampRenderDeadline(120_000, 240_000)).toBe(120_000);
    expect(clampRenderDeadline(999_999, 240_000)).toBe(240_000);
    expect(clampRenderDeadline(999_999, 600_000)).toBe(RENDER_INPUT_LIMITS.maxDeadlineMs);
    expect(clampRenderDeadline(Number.NaN, 240_000)).toBe(240_000);
  });
});

describe("页面网络白名单", () => {
  it("只允许 data/blob/about", () => {
    for (const url of ["data:image/png;base64,AA==", "blob:http://renderer/abc", "about:blank", "about:srcdoc"]) {
      expect(isAllowedRuntimeUrl(url), url).toBe(true);
    }
  });

  it("拒绝公网、内网、云元数据与本地文件协议", () => {
    for (const url of [
      "https://example.com/a.js",
      "http://169.254.169.254/latest/meta-data/",
      "http://127.0.0.1:2019/config/",
      "http://postgres:5432/",
      "file:///etc/passwd",
      "ws://renderer:3210",
      "javascript:alert(1)",
      "//example.com/a",
      "not a url",
    ]) {
      expect(isAllowedRuntimeUrl(url), url).toBe(false);
    }
  });
});

describe("输出校验", () => {
  it("接受白名单内且哈希/尺寸/类型一致的 WebP", () => {
    const buffer = webp();
    const images = heroImages(buffer);
    const frame = Buffer.alloc(buffer.byteLength);
    expect(isWebpBuffer(buffer)).toBe(true);
    expect(() => assertRenderOutput(images, new Map([["hero", buffer]]), frame)).not.toThrow();
    expect(() => encodeFrame({ schemaVersion: 1, requestId: "x", irHash: "b".repeat(64), versions: { kitVersion: "k", irVersion: 2, presetVersion: "p", viewSetVersion: "v", rendererVersion: "r" }, platform: "linux-x64", renderMs: 1, images, stats: null }, new Map([["hero", buffer]]))).not.toThrow();
  });

  it("拒绝非 WebP、尺寸不符、白名单外名称与哈希不一致", () => {
    const buffer = webp();
    const images = heroImages(buffer);
    const frame = Buffer.alloc(buffer.byteLength);
    expect(() => assertRenderOutput(images, new Map([["hero", Buffer.from("not-webp")]]), frame)).toThrow(
      RenderInputBudgetError,
    );
    expect(() => assertRenderOutput([{ ...images[0]!, width: 512 }], new Map([["hero", buffer]]), frame)).toThrow(
      RenderInputBudgetError,
    );
    expect(() => assertRenderOutput([{ ...images[0]!, name: "other" }], new Map([["other", buffer]]), frame)).toThrow(
      RenderInputBudgetError,
    );
    expect(() =>
      assertRenderOutput([{ ...images[0]!, sha256: "0".repeat(64) }], new Map([["hero", buffer]]), frame),
    ).toThrow(RenderInputBudgetError);
  });

  it("拒绝超过单图上限的 hero", () => {
    const tooLarge = Buffer.concat([webp(), Buffer.alloc(4 * 1024 * 1024)]);
    const images = buildImageMetas([{ name: "hero", buffer: tooLarge, width: 1024, height: 1024 }]);
    expect(() => assertRenderOutput(images, new Map([["hero", tooLarge]]), tooLarge)).toThrow(RenderInputBudgetError);
  });
});
