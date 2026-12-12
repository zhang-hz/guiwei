// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { publishWarnings } from "../data/http/warnings-bus";
import { WarningsToast } from "./Overlays";

// jsdom 下手动调用 act 需要显式声明；testing-library 的 render 同样依赖这个标记。
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

function publish(values: readonly unknown[], requestPath?: string): void {
  act(() => {
    publishWarnings(values, requestPath === undefined ? {} : { requestPath });
  });
}

describe("WarningsToast", () => {
  it("无警告时不渲染提示层", () => {
    const { container } = render(<WarningsToast />);

    publish([]);

    expect(container.querySelector('[data-testid="warning-toasts"]')).toBeNull();
  });

  it.each([
    ["CATALOG_DEGRADED", "商品目录暂不可用，已改为手动填写"],
    ["AI_DEGRADED", "AI 暂不可用，已降级为基础能力"],
  ] as const)("全局作用域警告 %s 映射中文提示", (code, copy) => {
    render(<WarningsToast />);

    publish([{ code }]);

    expect(screen.getByText(copy)).toBeTruthy();
  });

  it("标签/柜体/模型功能区警告不进入全局提示", () => {
    const { container } = render(<WarningsToast />);

    publish([
      { code: "LABEL_TEXT_TRUNCATED", field: "name", message: "名称过长，已按标签宽度截断" },
      { code: "LABEL_FONT_TOO_SMALL", field: "location", message: "位置字号偏小" },
      { code: "CAPACITY_CHANGE", cellKey: "cab-1-s0:r0:c0", message: "容量展示变化" },
      { code: "STACK_STABILITY", cellKey: "cab-1-s0:r0:c0", message: "上层总占位偏大" },
      { code: "READABILITY", cellKey: "cab-1-s0:r0:c0", message: "容器偏多" },
      { code: "MODEL_FALLBACK_PREVIOUS", message: "已回退到上一版本" },
    ]);

    expect(container.querySelector('[data-testid="warning-toasts"]')).toBeNull();
  });

  it("未知码不误弹：契约外警告不进入全局提示", () => {
    const { container } = render(<WarningsToast />);

    publish([{ code: "SERVICE_NOTE", message: "服务端补充说明" }, { code: "SERVICE_NOTE" }]);

    expect(container.querySelector('[data-testid="warning-toasts"]')).toBeNull();
    expect(screen.queryByText("服务端补充说明")).toBeNull();
  });

  it("同一类全局警告同屏去重，不同码各保留一条", () => {
    render(<WarningsToast />);

    publish([
      { code: "AI_DEGRADED" },
      { code: "AI_DEGRADED" },
      { code: "CATALOG_DEGRADED" },
    ]);

    expect(screen.getAllByText("AI 暂不可用，已降级为基础能力")).toHaveLength(1);
    expect(screen.getAllByText("商品目录暂不可用，已改为手动填写")).toHaveLength(1);
  });

  it("设备壳之外的页面可用视口定位，避免长页面滚动后提示不可见", () => {
    const { container } = render(<WarningsToast fixed />);

    publish([{ code: "AI_DEGRADED" }]);

    // 定位与层级归容器 `.toast-host`：页面只声明 `data-fixed`，具体 fixed 定位在 overlays.css，
    // 避免每条提示各自定位（长页面滚动后落到页面底部）。
    const stack = container.querySelector<HTMLElement>('[data-testid="warning-toasts"]');
    expect(stack?.getAttribute("data-fixed")).toBe("1");
    expect(stack?.className).toContain("toast-host");
  });

  it("自动消失：5 秒后清除，不阻断页面操作", () => {
    vi.useFakeTimers();
    const { container } = render(<WarningsToast />);

    publish([{ code: "AI_DEGRADED" }]);
    const stack = container.querySelector<HTMLElement>('[data-testid="warning-toasts"]');
    // 不阻断页面操作由容器样式保证（`.toast-host { pointer-events: none }`，见 material 契约）；
    // 组件层只断言容器结构与堆叠档位。
    expect(stack?.className).toContain("toast-host--stack");
    expect(stack?.getAttribute("data-fixed")).toBe("0");
    expect(screen.getByText("AI 暂不可用，已降级为基础能力")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(4_999);
    });
    expect(screen.getByText("AI 暂不可用，已降级为基础能力")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText("AI 暂不可用，已降级为基础能力")).toBeNull();
  });
});
