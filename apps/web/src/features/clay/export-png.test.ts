/**
 * export-png 纯逻辑单元测试（node 环境；不调用 canvas）。
 */

import { describe, expect, it } from "vitest";

import { CLAY_PNG_MAX_DPR, CLAY_PNG_MIN_HEIGHT, CLAY_PNG_MIN_WIDTH, clayPngFileName, resolveCaptureTarget } from "./export-png";

describe("export-png", () => {
  it("最小尺寸 1024×768，低于最小值被提升", () => {
    const target = resolveCaptureTarget({ width: 320, height: 200 });
    expect(target.width).toBe(CLAY_PNG_MIN_WIDTH);
    expect(target.height).toBe(CLAY_PNG_MIN_HEIGHT);
  });

  it("dpr 封顶 2 且不低于 1", () => {
    expect(resolveCaptureTarget({ dpr: 3 }).dpr).toBe(CLAY_PNG_MAX_DPR);
    expect(resolveCaptureTarget({ dpr: 0.2 }).dpr).toBe(1);
  });

  it("背景默认透明（null），显式色保留", () => {
    expect(resolveCaptureTarget().backgroundColor).toBeNull();
    expect(resolveCaptureTarget({ backgroundColor: "#f4efe6" }).backgroundColor).toBe("#f4efe6");
  });

  it("文件名可预测（UTC 时间戳、前缀清洗）", () => {
    const date = new Date(Date.UTC(2026, 10, 13, 23, 45, 6));
    expect(clayPngFileName("clay-model", date)).toBe("clay-model-20261113-234506.png");
    expect(clayPngFileName("模型 预览 A", date)).toBe("a-20261113-234506.png");
    expect(clayPngFileName("", date)).toBe("clay-model-20261113-234506.png");
  });
});
