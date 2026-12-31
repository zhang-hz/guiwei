/**
 * 可见视口矩形锚定的纯函数契约。
 *
 * 验证可见高度/宽度取小、独立布局视口取大、缩放门控、键盘偏移门控、失焦恢复与异常值忽略；
 * 不启动浏览器：真实 iOS 主屏模式的 letterbox 与键盘事件时序由真机复核，headless 只锁住计算口径。
 */
import { describe, expect, it } from "vitest";

import {
  isVisualViewportSettled,
  MIN_VISIBLE_HEIGHT,
  measureVisibleViewportHeight,
  measureVisibleViewportRect,
  resolveViewportKeyboardPhase,
  type ViewportRectSource,
} from "./viewport-anchor";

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

const BASE_VIEWPORT: ViewportRectSource = {
  innerWidth: 390,
  innerHeight: 844,
  visualWidth: 390,
  visualHeight: 844,
  visualScale: 1,
  visualOffsetTop: 0,
  visualOffsetLeft: 0,
  documentWidth: 390,
  documentHeight: 844,
};

describe("可见视口矩形测量", () => {
  it("键盘打开：矩形跟随 visualViewport 的缩小与偏移，底边贴着键盘上沿", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        visualHeight: 500,
        visualOffsetTop: 120,
        visualOffsetLeft: 6,
        keyboardPhase: "editing",
      }),
    ).toEqual({ width: 390, height: 500, offsetTop: 120, offsetLeft: 6 });
  });

  it("iOS 26.2 键盘平移：innerHeight 与 visualHeight 同为 500 时仍判定缩小并保留偏移", () => {
    // 布局高度取 innerHeight 与 documentHeight 的较大值（844），不能把 innerHeight=500
    // 当作布局高度，否则键盘偏移会被误清零。
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        innerHeight: 500,
        visualHeight: 500,
        documentHeight: 844,
        innerWidth: 390,
        documentWidth: 390,
        visualWidth: 390,
        visualOffsetTop: 120,
        keyboardPhase: "editing",
      }),
    ).toEqual({ width: 390, height: 500, offsetTop: 120, offsetLeft: 0 });
  });

  it("iOS 26.2 失焦恢复：同快照 reset 到布局视口高度/宽度并清零偏移", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        innerHeight: 500,
        visualHeight: 500,
        documentHeight: 844,
        innerWidth: 390,
        documentWidth: 390,
        visualWidth: 390,
        visualOffsetTop: 120,
        keyboardPhase: "recovering",
      }),
    ).toEqual({ width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
  });

  it("recovering 宽度取 innerWidth/documentWidth 的较大值，不受残留 visualWidth 影响", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        innerWidth: 390,
        documentWidth: 430,
        visualWidth: 300,
        keyboardPhase: "recovering",
      }),
    ).toEqual({ width: 430, height: 844, offsetTop: 0, offsetLeft: 0 });
  });

  it("捏合缩放（scale ≠ 1）不当作键盘：忽略视觉视口尺寸与偏移", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        visualScale: 1.6,
        visualWidth: 220,
        visualHeight: 480,
        visualOffsetTop: 96,
        visualOffsetLeft: 32,
        keyboardPhase: "editing",
      }),
    ).toEqual({ width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
  });

  it("可编辑输入失焦后的恢复阶段：复位偏移与高度，不滞留在残留缩小态", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        visualHeight: 500,
        visualOffsetTop: 120,
        visualOffsetLeft: 12,
        keyboardPhase: "recovering",
      }),
    ).toEqual({ width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
  });

  it("idle 不采用 visualViewport 偏移，避免恢复后把残留平台偏移带入非键盘场景", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        visualOffsetTop: 120,
        visualOffsetLeft: 12,
        keyboardPhase: "idle",
      }),
    ).toEqual({ width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
  });

  it("编辑态高度回到布局高度（含容差）后不再采用残留偏移", () => {
    // 高度差在 1px 容差内视为键盘没有压缩可见视口，偏移必须归零。
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        visualHeight: 843,
        visualOffsetTop: 120,
        visualOffsetLeft: 12,
        keyboardPhase: "editing",
      }),
    ).toEqual({ width: 390, height: 843, offsetTop: 0, offsetLeft: 0 });
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        visualHeight: 844,
        visualOffsetTop: 120,
        visualOffsetLeft: 12,
        keyboardPhase: "editing",
      }),
    ).toEqual({ width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
  });

  it("无键盘时高度仍取 innerHeight / visualViewport / 文档视口的最小值", () => {
    // 既有 letterbox 语义：视觉视口大于 innerHeight 时以布局视口为准。
    expect(
      measureVisibleViewportRect({
        innerWidth: 390,
        innerHeight: 894,
        visualWidth: 390,
        visualHeight: 956,
        visualScale: 1,
        keyboardPhase: "idle",
      })?.height,
    ).toBe(894);
    // 反向同样成立：布局视口偏大时视觉视口给出真实可见高度。
    expect(
      measureVisibleViewportRect({
        innerWidth: 390,
        innerHeight: 956,
        visualWidth: 390,
        visualHeight: 894,
        visualScale: 1,
        keyboardPhase: "idle",
      })?.height,
    ).toBe(894);
    // 文档视口高度仍是独立兜底候选。
    expect(
      measureVisibleViewportRect({
        innerWidth: 390,
        innerHeight: 956,
        visualWidth: 390,
        visualHeight: 956,
        visualScale: 1,
        documentWidth: 390,
        documentHeight: 894,
        keyboardPhase: "idle",
      })?.height,
    ).toBe(894);
  });

  it("宽度同样取 innerWidth / 文档视口 / 视觉视口的小值，偏移不为负", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        innerWidth: 430,
        visualWidth: 390,
        documentWidth: 430,
        visualHeight: 520,
        visualOffsetTop: -40,
        keyboardPhase: "editing",
      }),
    ).toEqual({ width: 390, height: 520, offsetTop: 0, offsetLeft: 0 });
  });

  it("高度异常（低于下限）时返回 null，调用方保持现值", () => {
    expect(
      measureVisibleViewportRect({
        ...BASE_VIEWPORT,
        visualHeight: MIN_VISIBLE_HEIGHT - 1,
        keyboardPhase: "editing",
      }),
    ).toBeNull();
  });
});

describe("键盘会话阶段", () => {
  const shrunk: ViewportRectSource = {
    ...BASE_VIEWPORT,
    visualHeight: 500,
    visualOffsetTop: 120,
  };

  it("聚焦进入 editing，失焦进入 recovering，视觉视口恢复后才回到 idle", () => {
    expect(resolveViewportKeyboardPhase("idle", false, BASE_VIEWPORT)).toBe("idle");
    expect(resolveViewportKeyboardPhase("idle", true, shrunk)).toBe("editing");
    expect(resolveViewportKeyboardPhase("editing", false, shrunk)).toBe("recovering");
    expect(resolveViewportKeyboardPhase("recovering", false, shrunk)).toBe("recovering");
    expect(resolveViewportKeyboardPhase("recovering", false, BASE_VIEWPORT)).toBe("idle");
    expect(resolveViewportKeyboardPhase("recovering", true, shrunk)).toBe("editing");
  });

  it("残留偏移、缩小高度或捏合缩放任一存在时，不把恢复阶段当作已恢复", () => {
    expect(
      resolveViewportKeyboardPhase("recovering", false, {
        ...BASE_VIEWPORT,
        visualOffsetTop: 24,
      }),
    ).toBe("recovering");
    expect(
      resolveViewportKeyboardPhase("recovering", false, {
        ...BASE_VIEWPORT,
        visualHeight: 600,
      }),
    ).toBe("recovering");
    expect(
      resolveViewportKeyboardPhase("recovering", false, {
        ...BASE_VIEWPORT,
        visualScale: 1.4,
      }),
    ).toBe("recovering");
  });

  it("恢复判定要求 visualWidth 也回到布局宽度，避免回 idle 后再次采信残留宽度", () => {
    expect(isVisualViewportSettled({ ...BASE_VIEWPORT, visualWidth: 360 })).toBe(false);
    expect(isVisualViewportSettled(BASE_VIEWPORT)).toBe(true);
    expect(
      resolveViewportKeyboardPhase("recovering", false, {
        ...BASE_VIEWPORT,
        visualWidth: 360,
      }),
    ).toBe("recovering");
  });

  it("iOS 26.2 布局视口按较大值：视觉视口回到布局高度/宽度后才视为已恢复", () => {
    const shifted = {
      ...BASE_VIEWPORT,
      innerHeight: 500,
      visualHeight: 500,
      documentHeight: 844,
      innerWidth: 390,
      documentWidth: 390,
      visualWidth: 390,
    };
    expect(isVisualViewportSettled(shifted)).toBe(false);
    expect(isVisualViewportSettled({ ...shifted, visualHeight: 844 })).toBe(true);
  });
});
