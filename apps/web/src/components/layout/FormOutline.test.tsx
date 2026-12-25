// @vitest-environment jsdom
/// <reference types="node" />
/**
 * FormOutline 测试：大纲导航语义、分组跳转、横向溢出标记、高亮项自动居中与 CSS 布局契约。
 *
 * 边界：只验证 jsdom 可复现的 DOM 行为与源样式契约；真实字体宽度、吸顶几何与命中区
 * 由隔离浏览器回归验证，这里不依赖字体度量。
 * 依赖：./FormOutline、node:fs/node:path（读取模块样式源）；不依赖页面/feature。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FormOutline, type FormOutlineItem } from "./FormOutline";

const ITEMS: readonly FormOutlineItem[] = [
  { id: "template", label: "模板" },
  { id: "name", label: "名称" },
  { id: "rooms", label: "房间" },
  { id: "dimensions", label: "尺寸" },
  { id: "structure", label: "结构" },
  { id: "appearance", label: "外观" },
];

const OUTLINE_CSS = readFileSync(
  resolve(import.meta.dirname, "FormOutline.module.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//gu, "");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 取以 selector 开始（且后接 `{`）的规则声明块。 */
function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{`, "u").exec(OUTLINE_CSS);
  if (!match) return "";
  const brace = OUTLINE_CSS.indexOf("{", match.index);
  const end = OUTLINE_CSS.indexOf("}", brace);
  if (brace === -1 || end === -1) return "";
  return OUTLINE_CSS.slice(match.index, end).replace(/\s+/gu, " ");
}

/** 把模拟几何值写到元素自身，覆盖 jsdom 没有布局导致的 0 尺寸。 */
function defineGeometry(
  element: HTMLElement,
  values: { scrollWidth?: number; clientWidth?: number; offsetLeft?: number },
): void {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    Object.defineProperty(element, key, { configurable: true, value });
  }
}

function OutlineHost() {
  return (
    <div data-scroll-root>
      <FormOutline items={ITEMS} />
      {ITEMS.map((item) => <section key={item.id} id={item.id} />)}
    </div>
  );
}

/** 把分组都放到大纲底边以下，让 scroll spy 选中第一个分组。 */
function placeFieldsBelowOutline(container: HTMLElement): void {
  for (const item of ITEMS) {
    const field = container.querySelector<HTMLElement>(`#${item.id}`);
    if (!field) throw new Error(`缺少分组锚点 ${item.id}`);
    vi.spyOn(field, "getBoundingClientRect").mockReturnValue({ top: 200 } as DOMRect);
  }
}

/** 让滚动事件的处理帧同步执行，以便在 jsdom 中断言 scroll spy 的结果。 */
function runAnimationFramesSynchronously(): void {
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callback(0);
    return 1;
  });
}

describe("FormOutline 结构与交互", () => {
  it("渲染 nav 语义、分组按钮与默认高亮", () => {
    const { container } = render(<FormOutline items={ITEMS} />);
    const nav = screen.getByRole("navigation", { name: "表单分组" });
    expect(nav).toBe(container.querySelector("nav"));
    expect(nav.getAttribute("data-testid")).toBe("form-outline");

    const tabs = Array.from(nav.querySelectorAll("button"));
    expect(tabs.map((tab) => tab.textContent)).toEqual(ITEMS.map((item) => item.label));
    expect(nav.children).toHaveLength(ITEMS.length);
    expect(tabs[0]?.getAttribute("aria-current")).toBe("true");
    for (const tab of tabs.slice(1)) {
      expect(tab.getAttribute("aria-current")).toBeNull();
    }
    tabs.forEach((tab, index) => {
      expect(tab.getAttribute("type")).toBe("button");
      expect(tab.getAttribute("data-testid")).toBe(`form-outline-item-${index}`);
    });
  });

  it("支持自定义 testId 与分项 testId", () => {
    render(
      <FormOutline
        items={ITEMS}
        testId="add-form-outline"
        itemTestId={(item, index) => `outline-${item.id}-${index}`}
      />,
    );
    expect(screen.getByTestId("add-form-outline").getAttribute("aria-label")).toBe("表单分组");
    expect(screen.getByTestId("outline-rooms-2").textContent).toBe("房间");
  });

  it("点击分组把目标分组滚到吸顶大纲下方", () => {
    const view = render(<OutlineHost />);
    const scroller = view.container.querySelector<HTMLElement>("[data-scroll-root]");
    const target = view.container.querySelector<HTMLElement>("#rooms");
    if (!scroller || !target) throw new Error("缺少滚动容器或分组锚点");
    const scrollTo = vi.fn();
    Object.defineProperty(scroller, "scrollTo", { configurable: true, value: scrollTo });
    Object.defineProperty(scroller, "scrollTop", { configurable: true, value: 50 });
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 300 } as DOMRect);

    fireEvent.click(screen.getByRole("button", { name: "房间" }));

    // 300（目标顶边）- 0（滚动容器顶边）+ 50（当前滚动）- 44（大纲高）- 8（呼吸）。
    expect(scrollTo).toHaveBeenCalledWith({ top: 298, behavior: "smooth" });
  });

  it("只在真实横向溢出时标记 data-overflow，并在窗口尺寸或 items 变化后同步", () => {
    const view = render(<FormOutline items={ITEMS} />);
    const nav = screen.getByRole("navigation", { name: "表单分组" });
    expect(nav.hasAttribute("data-overflow")).toBe(false);

    defineGeometry(nav, { scrollWidth: 260, clientWidth: 200 });
    fireEvent(window, new Event("resize"));
    expect(nav.getAttribute("data-overflow")).toBe("1");

    // 1px 内的取整误差不算可滚动内容，不启用渐隐。
    defineGeometry(nav, { scrollWidth: 201, clientWidth: 200 });
    fireEvent(window, new Event("resize"));
    expect(nav.hasAttribute("data-overflow")).toBe(false);

    defineGeometry(nav, { scrollWidth: 240, clientWidth: 200 });
    fireEvent(window, new Event("resize"));
    expect(nav.getAttribute("data-overflow")).toBe("1");

    defineGeometry(nav, { scrollWidth: 200, clientWidth: 200 });
    view.rerender(<FormOutline items={ITEMS.slice(0, 3)} />);
    expect(screen.getByRole("navigation", { name: "表单分组" }).hasAttribute("data-overflow")).toBe(
      false,
    );
  });

  it("无横向溢出时高亮切换不触发大纲自身滚动", () => {
    const view = render(<OutlineHost />);
    const scroller = view.container.querySelector<HTMLElement>("[data-scroll-root]");
    if (!scroller) throw new Error("缺少滚动容器");
    const nav = screen.getByRole("navigation", { name: "表单分组" });
    const scrollTo = vi.fn();
    Object.defineProperty(nav, "scrollTo", { configurable: true, value: scrollTo });
    defineGeometry(nav, { scrollWidth: 200, clientWidth: 200 });
    placeFieldsBelowOutline(view.container);
    runAnimationFramesSynchronously();

    fireEvent.scroll(scroller);

    expect(screen.getByRole("button", { name: "模板" }).getAttribute("aria-current")).toBe("true");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("横向溢出时把高亮项滚动到大纲中部", () => {
    const view = render(<OutlineHost />);
    const scroller = view.container.querySelector<HTMLElement>("[data-scroll-root]");
    if (!scroller) throw new Error("缺少滚动容器");
    const nav = screen.getByRole("navigation", { name: "表单分组" });
    const scrollTo = vi.fn();
    Object.defineProperty(nav, "scrollTo", { configurable: true, value: scrollTo });
    defineGeometry(nav, { scrollWidth: 300, clientWidth: 200 });
    const activeTab = screen.getByRole("button", { name: "模板" });
    defineGeometry(activeTab, { offsetLeft: 150, clientWidth: 40 });
    placeFieldsBelowOutline(view.container);
    runAnimationFramesSynchronously();

    fireEvent.scroll(scroller);

    expect(activeTab.getAttribute("aria-current")).toBe("true");
    // 150（高亮项左缘）- (200 - 40) / 2 = 70。
    expect(scrollTo).toHaveBeenCalledWith({ left: 70, behavior: "smooth" });
  });
});

describe("FormOutline 布局契约", () => {
  it("内容可容纳时居中为内容宽度胶囊，溢出时才启用右缘渐隐", () => {
    const root = ruleBody(".root");
    expect(root).toContain("position: sticky");
    expect(root).toContain("top: var(--sp-1)");
    expect(root).toContain("height: calc(var(--form-outline-h) + 2px)");
    expect(root).toContain("width: fit-content");
    expect(root).toContain("max-width: 100%");
    expect(root).toContain("margin-inline: auto");
    expect(root).toContain("padding: 0 var(--sp-4)");
    expect(root).toContain("overflow-x: auto");
    expect(root).not.toContain("justify-content: center");
    expect(root).not.toContain("mask-image");

    const overflowMask = ruleBody('.root[data-overflow="1"]');
    expect(overflowMask).toContain("-webkit-mask-image");
    expect(overflowMask).toContain("mask-image");
  });
});
