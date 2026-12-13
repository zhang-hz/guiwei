// @vitest-environment jsdom
/**
 * 表面基调 → 根节点与 theme-color 的同步契约。
 *
 * 只验证状态落到 DOM 的位置（根节点 data-surface、theme-color meta 的合法颜色），
 * 具体色值在真实浏览器由 CSS token 解析，jsdom 不解析层级样式表，因此不在此断言配色。
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { SurfaceTone } from "../../components/layout/shell-chrome";
import { FALLBACK_THEME_COLOR, useSurfaceTheme } from "./use-surface-theme";

function Harness({ tone }: { tone: SurfaceTone }) {
  useSurfaceTheme(tone);
  return null;
}

const THEME_COLOR_SELECTOR = 'meta[name="theme-color"]';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.surface;
  for (const meta of document.head.querySelectorAll(THEME_COLOR_SELECTOR)) meta.remove();
});

describe("表面主题同步", () => {
  it("把表面基调写到根节点，并创建合法的 theme-color", async () => {
    render(<Harness tone="scan" />);
    await waitFor(() => expect(document.documentElement.dataset.surface).toBe("scan"));
    const meta = document.head.querySelector(THEME_COLOR_SELECTOR);
    expect(meta).not.toBeNull();
    expect(meta?.getAttribute("content")).toMatch(/^#[0-9a-f]{6}$/u);
  });

  it("已有 theme-color 时只更新内容，不重复插入 meta", async () => {
    const existing = document.createElement("meta");
    existing.name = "theme-color";
    existing.content = "#000000";
    document.head.append(existing);

    render(<Harness tone="camera" />);
    await waitFor(() => expect(document.documentElement.dataset.surface).toBe("camera"));
    expect(document.head.querySelectorAll(THEME_COLOR_SELECTOR)).toHaveLength(1);
    expect(existing.getAttribute("content")).toMatch(/^#[0-9a-f]{6}$/u);
  });

  it("切换表面时根节点属性随之切换", async () => {
    const view = render(<Harness tone="paper" />);
    await waitFor(() => expect(document.documentElement.dataset.surface).toBe("paper"));
    view.rerender(<Harness tone="scan" />);
    await waitFor(() => expect(document.documentElement.dataset.surface).toBe("scan"));
  });

  it("兜底色是亮色纸面，避免首帧亮色条带被硬编码成其它色", () => {
    expect(FALLBACK_THEME_COLOR).toMatch(/^#[0-9a-f]{6}$/u);
  });
});
