/// <reference types="node" />
/**
 * 顶部系统接缝契约：零像素取色元素 + 页面背景顶部同色连续。
 *
 * 覆盖的是「不可见元素契约」与「颜色同源」，不覆盖真机系统状态栏视觉效果：
 * iOS 主屏 Web App 的系统顶部区域由 WebKit/UIKit 绘制，headless WebKit 没有系统层，
 * 因此本测试只能锁住静态规则（元素存在条件、零像素手段、颜色来源、过渡几何）。
 * 真机验收边界见 docs/research/3d-and-pwa.md §4.5 与 docs/progress/top-seam-fix-092.md。
 *
 * 说明：Vitest 默认不处理 CSS（`?raw` 为原始文本），这里直接读源文件做契约断言。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss, tokenValue, tokenValueIn } from "./token-source";

/** 源码根 = apps/web/src；本文件位于 src/styles。 */
const SOURCE_ROOT = resolve(import.meta.dirname, "..");

/** 读取 apps/web/src 下的源文件（样式或 TSX）。 */
function readSource(relativePath: string): string {
  return readFileSync(resolve(SOURCE_ROOT, relativePath), "utf8");
}

/** 读取样式源文件。 */
function readStyle(relativePath: string): string {
  return readSource(`styles/${relativePath}`);
}

/** 去掉注释，避免把规则说明里的示例代码当成实现。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, "");
}

/** 取单条选择器的声明块并折叠空白；找不到时返回空串。 */
function ruleBody(css: string, selector: string): string {
  const source = stripComments(css);
  const start = source.indexOf(`${selector} {`);
  if (start === -1) return "";
  const end = source.indexOf("}", start);
  if (end === -1) return "";
  return source.slice(start, end).replace(/\s+/gu, " ");
}

/** 从声明块中取单个声明的值（未找到返回空串）。 */
function declaration(body: string, property: string): string {
  const match = new RegExp(`${property}:\\s*([^;]+);`, "u").exec(`${body};`);
  return match?.[1]?.trim() ?? "";
}

/** 解析 px 数值；非 px 值返回 NaN。 */
function px(value: string): number {
  const match = /^(\d+(?:\.\d+)?)px$/u.exec(value.trim());
  return match ? Number(match[1]) : Number.NaN;
}

describe("零像素顶部取色元素：元素契约", () => {
  const shell = readStyle("shell.css");
  const body = ruleBody(shell, ".app-top-edge");

  it("只在壳层声明一次，且被壳层渲染唯一一份", () => {
    expect(body, ".app-top-edge 缺少样式规则").not.toBe("");
    const deviceShell = readSource("app/shell/DeviceShell.tsx");
    expect(deviceShell.match(/<TopEdgeColorSource\s*\/>/gu) ?? []).toHaveLength(1);
    // 组件本身是唯一实现点：不得在页面或其它壳层再复制一份取色元素。
    const component = readSource("app/shell/TopEdgeColorSource.tsx");
    expect(component.match(/className="app-top-edge"/gu) ?? []).toHaveLength(1);
  });

  it("固定贴在页面顶边，尺寸满足 WebKit 的候选判定（顶部 4px 内、边框盒 >10px、满屏宽）", () => {
    expect(declaration(body, "position")).toBe("fixed");
    expect(declaration(body, "top")).toBe("0");
    expect(declaration(body, "left")).toBe("0");
    expect(declaration(body, "right")).toBe("0");
    // 高度取整为 12px：既超过 WebKit 的 10px 门槛，也不形成可感知的可见色块。
    const height = px(declaration(body, "height"));
    expect(Number.isNaN(height)).toBe(false);
    expect(height).toBeGreaterThan(10);
    expect(height).toBeLessThanOrEqual(16);
    // 采样点必须由本元素接住；z-index 必须是非负的有效整数。
    expect(Number.parseInt(declaration(body, "z-index"), 10)).toBeGreaterThanOrEqual(0);
  });

  it("不参与命中、不遮挡交互", () => {
    expect(declaration(body, "pointer-events")).toBe("none");
    expect(declaration(body, "position")).not.toContain("sticky");
  });

  it("用 background-clip: text + 空元素实现零像素：颜色有声明、绘制无像素", () => {
    // 颜色仍来自 surface token，元素不是第二处取色来源。
    expect(declaration(body, "background-color")).toBe("var(--surface-underpage)");
    expect(declaration(body, "-webkit-background-clip")).toBe("text");
    expect(declaration(body, "background-clip")).toBe("text");
    // 文本必须为空（组件侧断言）；元素不得用会释放系统 edge 的隐藏方式。
    expect(body).not.toContain("display: none");
    expect(body).not.toContain("visibility: hidden");
    expect(body).not.toMatch(/(?:^|;\s)opacity:/u);
    // 不得出现「可见顶帽」式的实色绘制属性组合：没有 border/box-shadow/filter。
    expect(body).not.toMatch(/border(?:-[a-z]+)?:\s*(?!0\b)/u);
    expect(body).not.toContain("box-shadow");
    expect(body).not.toMatch(/filter:/u);
  });

  it("仅 standalone 渲染：非独立 Web App 不出现元素，而不是隐藏元素", () => {
    const component = readSource("app/shell/TopEdgeColorSource.tsx");
    expect(component).toContain("useInstalled");
    expect(component).toContain("if (!installed) return null;");
  });
});

describe("顶部取色：颜色随表面基调与主题变化（同源 token）", () => {
  it("元素只消费 --surface-underpage，不写十六进制/内联色", () => {
    const shell = readStyle("shell.css");
    const body = ruleBody(shell, ".app-top-edge");
    expect(body).toContain("background-color: var(--surface-underpage)");
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b/iu);
    expect(body).not.toContain("background: var(");
    const component = readSource("app/shell/TopEdgeColorSource.tsx");
    expect(component).not.toContain("style=");
  });

  it("三套主题各自解析自己的页面外底色", () => {
    const themes = readTokenCss();
    // 默认（暖瓷 paper）走 semantic 的语义映射，不在主题块重复。
    expect(tokenValue("--surface-underpage")).toBe("#f7f2e9");
    expect(tokenValueIn(':root[data-mood="studio"]', "--surface-underpage")).toBe("#fafbfd");
    expect(tokenValueIn(':root[data-mood="dusk"]', "--surface-underpage")).toBe("#2a2319");
    expect(themes).toContain(':root[data-mood="studio"]');
    expect(themes).toContain(':root[data-mood="dusk"]');
  });

  it("沉浸表面覆盖为取景底色，深度取景页整条同色（无接缝）", () => {
    expect(tokenValueIn(':root[data-surface="camera"]', "--surface-underpage")).toBe("#0b0a09");
    expect(tokenValueIn(':root[data-surface="scan"]', "--surface-underpage")).toBe("#0a0908");
    const shell = readStyle("shell.css");
    expect(ruleBody(shell, '.app[data-surface="camera"] .app-bg')).toContain(
      "background: var(--surface-camera-bg)",
    );
    expect(ruleBody(shell, '.app[data-surface="scan"] .app-bg')).toContain(
      "background: var(--surface-scan-bg)",
    );
  });

  it("旧系统/浏览器兜底保留：theme-color 同步与状态栏 style 不是 black-translucent", () => {
    const hook = readSource("app/shell/use-surface-theme.ts");
    expect(hook).toContain('meta[name="theme-color"]');
    expect(hook).toContain("--surface-underpage");
    const html = readFileSync(resolve(SOURCE_ROOT, "../index.html"), "utf8");
    expect(html).toContain('<meta name="theme-color" content="#f7f2e9" />');
    expect(html).toContain('content="default"');
    // edge-to-edge（black-translucent）会让 WebKit 的顶部取色/去模糊机制整体失效。
    // 只约束 meta 的取值：注释里可以解释这条反例，属性一旦改成该值即失败。
    expect(html).not.toMatch(/apple-mobile-web-app-status-bar-style"[^>]*content="black-translucent"/u);
    expect(html).not.toMatch(/content="black-translucent"/u);
  });
});

describe("页面背景顶部：与取色元素同色平铺后再过渡", () => {
  const base = readStyle("base.css");
  const body = ruleBody(base, ".app-bg");
  const hold = px(declaration(body, "--bg-top-hold"));
  const fade = px(declaration(body, "--bg-top-fade"));

  it("平铺高度在 8–16px，过渡长度约 48px", () => {
    expect(Number.isNaN(hold)).toBe(false);
    expect(hold).toBeGreaterThanOrEqual(8);
    expect(hold).toBeLessThanOrEqual(16);
    expect(fade).toBe(48);
  });

  it("背景第一层是同色平铺 → 透明，第二层仍是原设计渐变", () => {
    expect(body).toContain("var(--surface-underpage) 0 var(--bg-top-hold)");
    expect(body).toContain(
      "transparent calc(var(--bg-top-hold) + var(--bg-top-fade))",
    );
    expect(body).toContain("var(--bg-gradient)");
    // 不能退化为整层实色（那会变成可见顶帽/色块）。
    expect(body).not.toContain("background: var(--surface-underpage)");
  });

  it("噪点从同色带之后淡入，避免接缝处逐像素抖动", () => {
    const noise = ruleBody(base, ".app-bg::after");
    expect(noise).toContain("mix-blend-mode: soft-light");
    expect(noise).toContain("transparent 0 var(--bg-top-hold)");
    expect(noise).toContain("mask-image");
  });

  it("颜色与几何分离：平铺/过渡是几何量，颜色只有一个来源 token", () => {
    // 不要为三个主题各写一份顶部色值；主题差异只经过 --surface-underpage。
    expect(body).not.toMatch(/data-mood/u);
    expect(readStyle("tokens/themes.css")).not.toContain("--bg-top-");
  });
});
