import { describe, expect, it } from "vitest";

import {
  DEFAULT_SCAN_ROI,
  sourceRoiForViewport,
  type ScanRoiRatio,
} from "./scan-region";

describe("扫码 ROI 计算", () => {
  it("竖屏取景时从 object-fit: cover 的可见区域取中间条带", () => {
    // 1920×1080 的视频在 390×640 的竖屏元素里按 cover 显示：可见源宽约 658px。
    expect(sourceRoiForViewport(1920, 1080, 390, 640)).toEqual({
      x: 683,
      y: 302,
      width: 553,
      height: 476,
    });
  });

  it("竖屏视频按高度裁切后仍只在可见范围内取框", () => {
    expect(sourceRoiForViewport(1080, 1920, 390, 640)).toEqual({
      x: 86,
      y: 570,
      width: 908,
      height: 780,
    });
  });

  it("拿不到元素尺寸时按整帧可见处理", () => {
    expect(sourceRoiForViewport(1920, 1080, 0, 0)).toEqual({
      x: 153,
      y: 302,
      width: 1613,
      height: 476,
    });
  });

  it("自定义比例可以覆盖整帧；结果始终夹紧在源画面内", () => {
    const full: ScanRoiRatio = { x: 0, y: 0, width: 1, height: 1 };
    expect(sourceRoiForViewport(1000, 1000, 1000, 1000, full)).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 1000,
    });
    const overflow = sourceRoiForViewport(800, 600, 800, 600, {
      x: 0.9,
      y: 0.95,
      width: 1,
      height: 1,
    });
    expect(overflow.x).toBeGreaterThanOrEqual(0);
    expect(overflow.y).toBeGreaterThanOrEqual(0);
    expect(overflow.x + overflow.width).toBeLessThanOrEqual(800);
    expect(overflow.y + overflow.height).toBeLessThanOrEqual(600);
    expect(overflow.width).toBeGreaterThan(0);
    expect(overflow.height).toBeGreaterThan(0);
  });

  it("非法视频尺寸返回 1×1 安全区域，默认比例为四边留白", () => {
    expect(sourceRoiForViewport(0, 0, 390, 640)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(sourceRoiForViewport(Number.NaN, 1080, 390, 640)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
    expect(DEFAULT_SCAN_ROI.x).toBeGreaterThan(0);
    expect(DEFAULT_SCAN_ROI.y).toBeGreaterThan(0);
    expect(DEFAULT_SCAN_ROI.width).toBeLessThan(1);
    expect(DEFAULT_SCAN_ROI.height).toBeLessThan(1);
  });
});
