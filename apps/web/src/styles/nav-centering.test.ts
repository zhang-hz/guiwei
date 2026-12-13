/// <reference types="node" />
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * 布局契约回归：页面标题居中 / gutter 单一来源 / 3D 页不自绘导航。
 *
 * 运行时像素验收（标题中心偏移 ≤1pt、gutter 20±0.5pt）由隔离浏览器截图测量，
 * 证据在 `docs/progress/ui-fix-088.md` 对应的 `.artifacts/wave-088-web/`；这里锁定
 * 让运行时断言成立的结构性条件，防止三列网格被改回「0/1/2 个动作偏移」的实现。
 *
 * 说明：Vitest 默认不处理 CSS，这里直接读源文件做契约断言。
 */
const SRC = resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return readFileSync(resolve(SRC, relativePath), "utf8");
}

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

describe("推入页/沉浸页导航：标题与右侧动作数量解耦、恒居中", () => {
  const shell = read("styles/shell.css");

  it("导航行三列 = 等宽弹性左右槽 + 内容宽中列", () => {
    const nav = ruleBody(shell, ".screen[data-scaffold] .screen__nav");
    expect(nav, "未找到脚手架导航行").not.toBe("");
    expect(nav).toContain(
      "grid-template-columns: minmax(var(--nav-h), 1fr) auto minmax(var(--nav-h), 1fr)",
    );
    // 中列必须自身居中，否则 text-align 只在中列内部生效（历史 +22/−26pt 偏移根因）。
    expect(ruleBody(shell, ".screen__nav-titles")).toContain("justify-self: center");
    expect(ruleBody(shell, ".screen__nav-titles")).toContain("text-align: center");
    expect(ruleBody(shell, ".screen__nav-leading")).toContain("justify-self: start");
    expect(ruleBody(shell, ".screen__nav-right")).toContain("justify-self: end");
  });

  it("沉浸页支持脚手架导航行（3D 页不再自绘 topbar）", () => {
    expect(shell).toContain('.screen--immersive[data-nav="1"]');
    expect(read("components/layout/ScreenScaffold.tsx")).toContain('data-nav={showsNav ? "1" : "0"}');
    expect(existsSync(resolve(SRC, "features/cabinet/components/CabinetTopBar.tsx"))).toBe(false);
    const cabinet = read("styles/cabinet.css");
    expect(cabinet).not.toContain(".cabinet-topbar");
    const screen = read("screens/CabinetScreen.tsx");
    expect(screen).not.toContain("CabinetTopBar");
    expect(screen).toContain('kind="immersive"');
    expect(screen).toContain("title={state.cabinet.name}");
  });
});

describe("gutter 单一 owner：壳层内容列与 Sheet body", () => {
  it("页面横向留白只来自 --page-gutter", () => {
    expect(ruleBody(read("styles/shell.css"), ".screen[data-scaffold] .page-column")).toContain(
      "padding-inline: var(--page-gutter)",
    );
    expect(ruleBody(read("styles/overlays.css"), ".sheet__body")).toContain("padding: 0 20px");
  });

});
