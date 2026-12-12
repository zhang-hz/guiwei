/**
 * 可见视口高度锚定的纯函数契约。
 *
 * 只验证测量规则（取小值、缩放门控、异常值忽略），不启动浏览器：
 * 真实 iOS 主屏模式的 letterbox 行为由真机复核，headless 只锁住计算口径。
 */
import { describe, expect, it } from "vitest";

import { MIN_VISIBLE_HEIGHT, measureVisibleViewportHeight } from "./viewport-anchor";

describe("可见视口高度测量", () => {
  it("普通浏览器：没有 visualViewport 时取 innerHeight", () => {
    expect(measureVisibleViewportHeight({ innerHeight: 844 })).toBe(844);
  });

  it("普通浏览器：两者一致时结果不变", () => {
    expect(measureVisibleViewportHeight({ innerHeight: 844, visualHeight: 844, visualScale: 1 })).toBe(
      844,
    );
  });

  it("iOS 主屏 letterbox：100vh 大于可视高度时以小者为准", () => {
    // innerHeight 是真实可视高度，visualViewport 被平台按整屏报告时不能把壳层撑大。
    expect(measureVisibleViewportHeight({ innerHeight: 894, visualHeight: 956, visualScale: 1 })).toBe(
      894,
    );
    // 反向也成立：任一来源偏大都不采信。
    expect(measureVisibleViewportHeight({ innerHeight: 956, visualHeight: 894, visualScale: 1 })).toBe(
      894,
    );
  });

  it("innerHeight / visualViewport 都被平台按整屏报告时，用文档视口高度兜底", () => {
    expect(
      measureVisibleViewportHeight({
        innerHeight: 956,
        visualHeight: 956,
        visualScale: 1,
        documentHeight: 894,
      }),
    ).toBe(894);
  });

  it("捏合缩放（scale ≠ 1）时不采信 visualViewport 高度，避免缩放改变壳层尺寸", () => {
    expect(measureVisibleViewportHeight({ innerHeight: 844, visualHeight: 500, visualScale: 1.6 })).toBe(
      844,
    );
  });

  it("高度取整，异常测量返回 null（调用方保持现值）", () => {
    expect(measureVisibleViewportHeight({ innerHeight: 843.6 })).toBe(844);
    expect(measureVisibleViewportHeight({ innerHeight: 0 })).toBeNull();
    expect(measureVisibleViewportHeight({ innerHeight: Number.NaN })).toBeNull();
    expect(measureVisibleViewportHeight({ innerHeight: MIN_VISIBLE_HEIGHT - 1 })).toBeNull();
    expect(measureVisibleViewportHeight({ innerHeight: MIN_VISIBLE_HEIGHT })).toBe(MIN_VISIBLE_HEIGHT);
  });
});
