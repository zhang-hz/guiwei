/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * 顶部“间歇性模糊”回归门禁。
 *
 * 背景：顶部的模糊来自两个并列的层，且都不在任何「顶栏 / header / nav」选择器上，
 * 所以按顶栏搜索定位不到：
 * - 客户端壳层 `.app-glow`：`filter: blur(10px)` 的氛围层，在透明页面可见、
 *   在相机/扫码表面被 `data-surface` 隐藏、在被页面自绘背景（3D 柜体/认证页）盖住，
 *   用户感知为「顶部有时多一层模糊」；
 * - 管理台 `.adm-header`：`backdrop-filter: blur(10px)`，而内容滚动根在标题行之下，
 *   没有任何内容从顶栏下方滚过，模糊没有可见收益，只是多一层实时合成；
 * - Add 页旧吸顶导航 `::before`：`backdrop-filter: blur(14px) + mask`，导航迁到
 *   ScreenScaffold 后已不可达，但规则留在样式里，随时可能被重新挂上。
 *
 * 本门禁锁住“顶部静态层不得再有独立模糊层”，同时保留设计语言本身：
 * 背景渐变 + 噪点（`.app-bg`）、玻璃材质（`.glass`）都保持不动。
 *
 * 顶部固定 chrome 不再有材质层：导航/页头/工具栏直接使用页面底色；滚动状态只保留
 * 1px 实色分隔线，没有玻璃填充、长渐隐或实时模糊。相机/扫码沉浸表面保持透明。
 *
 * 说明：Vitest 默认不处理 CSS（`?raw` 为空串），这里直接读源文件做契约断言。
 */
function read(relativePath: string): string {
  return readFileSync(resolve(import.meta.dirname, "..", relativePath), "utf8");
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

describe("客户端壳层顶部：不再叠加独立模糊层", () => {
  it("壳层 DOM 不渲染 .app-glow，只有唯一背景层 .app-bg", () => {
    const shell = read("app/shell/DeviceShell.tsx");
    expect(shell).not.toContain("app-glow");
    expect(shell.match(/className="app-bg"/gu) ?? []).toHaveLength(1);
  });

  it("base.css 不再声明氛围滤镜层，背景渐变只由 .app-bg 绘制", () => {
    const base = read("styles/base.css");
    expect(base).not.toContain(".app-glow");
    // 顶部装饰用 filter: blur 不得回到基础层；玻璃材质仍只允许在 glass.css。
    expect(stripComments(base)).not.toMatch(/filter:\s*blur/);
    const bg = ruleBody(base, ".app-bg");
    // 设计渐变仍是唯一页面背景；顶部同色带是同一图层内的背景层，不是额外可见色块。
    expect(bg).toContain("var(--bg-gradient)");
    expect(bg).toContain("var(--surface-underpage)");
    expect(ruleBody(base, ".app")).not.toContain("background: var(--bg-gradient)");
    expect(ruleBody(read("app/styles/app-shell.css"), ".app.app--standalone")).not.toContain(
      "background: var(--bg-gradient)",
    );
    // 噪点属于设计语言：保留（顶部同色带内由遮罩淡出，避免接缝逐像素抖动）。
    expect(base).toContain(".app-bg::after");
    expect(base).toContain("mix-blend-mode: soft-light");
    expect(ruleBody(base, ".app-bg::after")).toContain("mask-image");
  });

  it("shell.css 不再有按 surface 隐藏氛围层的条件规则", () => {
    const shell = read("styles/shell.css");
    expect(shell).not.toContain("app-glow");
  });

  it("壳层顶部的静态层（安全区 / 导航 / 页头本体）不得再挂 backdrop-filter", () => {
    const shell = read("styles/shell.css");
    for (const selector of [
      ".app-top",
      ".screen[data-scaffold] .screen__nav",
      ".screen[data-scaffold] .screen__header",
    ]) {
      expect(ruleBody(shell, selector), `${selector} 必须显式 backdrop-filter: none`).toContain(
        "backdrop-filter: none",
      );
    }
  });

  it("顶部固定 chrome 使用页面底色，不再有滚动白雾；滚动态只保留 1px 实色分隔", () => {
    const shell = read("styles/shell.css");
    // 固定导航/页头/工具栏与页面根同底色，不再用白色玻璃/渐变遮挡内容。
    for (const selector of [
      ".screen[data-scaffold] .screen__nav",
      ".screen[data-scaffold] .screen__header",
      ".screen[data-scaffold] .screen__toolbar",
    ]) {
      expect(ruleBody(shell, selector), `${selector} 必须使用页面底色`).toContain(
        "background: var(--surface-underpage)",
      );
    }
    // 旧的长渐隐/白玻璃层不再产生材质。
    expect(shell).not.toContain("--screen-glass-fade");
    expect(shell).not.toContain("backdrop-filter: blur");
    expect(shell).not.toContain("--glass-fill");
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__scroll-fade")).toContain(
      "display: none",
    );
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__chrome-glass-blur")).toContain(
      "display: none",
    );
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__chrome-glass::before")).toContain(
      "display: none",
    );
    // 固定行底边始终有一条 1px 实色分隔线；没有渐变、模糊或长渐隐。
    const separator = ruleBody(
      shell,
      ".screen[data-scaffold] .screen__chrome-glass::after",
    );
    expect(separator).toContain("height: 1px");
    expect(separator).toContain("background: var(--separator)");
    expect(separator).not.toContain("gradient");
    expect(separator).not.toContain("backdrop-filter");
    expect(separator).toContain("opacity: 1");
    // tab 页隐藏该线；pushed 页保留（见下一条）。
    expect(shell).toContain(
      ".screen[data-scaffold].screen--tab .screen__chrome-glass::after",
    );
    expect(
      ruleBody(
        shell,
        ".screen[data-scaffold].screen--tab .screen__chrome-glass::after",
      ),
    ).toContain("display: none");
    expect(shell).not.toContain('[data-scrolled="1"] .screen__chrome-glass::after');
    // 相机/扫码沉浸表面保持透明，不套页面底色。
    expect(shell).toContain(':root[data-surface="camera"]');
    expect(shell).toContain(':root[data-surface="scan"]');
    expect(shell).toContain(":root[data-surface=\"camera\"] .screen[data-scaffold] .screen__nav");
    expect(shell).toContain("background: transparent");
  });

  it("玻璃材质仍在 glass.css 唯一实现（没有为了去模糊误删设计语言）", () => {
    const glass = read("styles/glass.css");
    expect(glass).toContain("backdrop-filter: blur(var(--glass-blur))");
    expect(glass).toContain("var(--glass-noise)");
  });
});

describe("Add 页顶部：旧吸顶磨砂层已删除", () => {
  it("add.css 不再保留 sticky 导航伪元素 / 14px backdrop blur / mask-image", () => {
    const add = stripComments(read("features/item/add-page.css"));
    expect(add).not.toContain(".navbar");
    expect(add).not.toContain("backdrop-filter");
    expect(add).not.toContain("mask-image");
    // 页面背景改由壳层承担，页面根不再自绘同一渐变。
    expect(add).not.toContain("var(--bg-gradient)");
  });
});

describe("管理台顶部：标题行不叠实时模糊", () => {
  it(".adm-header 使用静态半透明压层，没有 backdrop-filter", () => {
    const adminShell = read("admin/styles/shell.css");
    const header = ruleBody(adminShell, ".adm-header");
    expect(header, ".adm-header 未找到").not.toBe("");
    expect(header).toContain("backdrop-filter: none");
    expect(header).not.toMatch(/backdrop-filter:\s*blur/);
    // 静态压层保留：视觉层级不变，只是不再实时模糊。
    expect(header).toContain("color-mix(in oklab, var(--surface) 74%, transparent)");
  });
});
