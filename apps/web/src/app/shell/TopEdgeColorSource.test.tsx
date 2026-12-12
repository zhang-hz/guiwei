// @vitest-environment jsdom
/**
 * 顶部系统取色元素：渲染条件与「空元素」契约。
 *
 * 只验证 React 侧的渲染契约：仅 standalone 出现、元素为空、无内联颜色。
 * 零像素是否真的不绘制由隔离浏览器截图前后逐像素对比验证（见
 * apps/web/scripts/top-seam-shots.mjs 与 .artifacts/wave-092-top/），
 * 系统状态栏取色本身只能真机验收。
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TopEdgeColorSource } from "./TopEdgeColorSource";

const installedState = vi.hoisted(() => ({ installed: false }));

vi.mock("../../platform/useInstalledDisplay", () => ({
  useInstalled: () => installedState.installed,
}));

beforeEach(() => {
  installedState.installed = false;
});

afterEach(() => {
  cleanup();
});

describe("顶部系统取色元素", () => {
  it("非 standalone（Safari 标签页 / 开发预览）不渲染任何 DOM", () => {
    const { container } = render(<TopEdgeColorSource />);
    expect(container.childElementCount).toBe(0);
    expect(document.querySelector(".app-top-edge")).toBeNull();
  });

  it("standalone 渲染唯一元素，且始终为空（background-clip: text 不会画出字形）", () => {
    installedState.installed = true;
    const { container } = render(<TopEdgeColorSource />);
    const element = document.querySelector<HTMLElement>(".app-top-edge");
    expect(element).not.toBeNull();
    expect(container.querySelectorAll(".app-top-edge")).toHaveLength(1);
    expect(element?.tagName).toBe("DIV");
    // 无文本、无子节点：元素只承载 computed 背景色。
    expect(element?.textContent).toBe("");
    expect(element?.childNodes).toHaveLength(0);
    expect(element?.children).toHaveLength(0);
    // 纯装饰：不进可访问性树。
    expect(element?.getAttribute("aria-hidden")).toBe("true");
  });

  it("颜色只由 CSS 类提供：不写内联 style，避免出现第二处颜色来源", () => {
    installedState.installed = true;
    render(<TopEdgeColorSource />);
    const element = document.querySelector<HTMLElement>(".app-top-edge");
    expect(element?.hasAttribute("style")).toBe(false);
    expect(element?.className).toBe("app-top-edge");
  });

  it("display-mode 变化后随重新渲染消失（不等同于 display: none 隐藏）", () => {
    installedState.installed = true;
    const view = render(<TopEdgeColorSource />);
    expect(document.querySelector(".app-top-edge")).not.toBeNull();

    installedState.installed = false;
    view.rerender(<TopEdgeColorSource />);
    expect(document.querySelector(".app-top-edge")).toBeNull();
  });
});
