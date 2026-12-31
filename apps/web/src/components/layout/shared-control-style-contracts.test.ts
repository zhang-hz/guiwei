/// <reference types="node" />
/**
 * 共享控件视觉契约（静态源码断言）。
 *
 * 覆盖：
 * - `SelectField` 展开态触发器不叠加强调色外圈，整条搜索行承担唯一焦点环，
 *   内部搜索输入不再画第二层 outline；
 * - `StatePanel` 的 compact 密度去掉页面级纵向最小高度并按语义间距收紧内边距，
 *   同时覆盖静默态的大块高度。
 *
 * 这些约束无法在 Node DOM 环境中真实渲染，直接对组件私有 CSS Module 断言，避免样式静默回退。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

function readModule(relativePath: string): string {
  return readFileSync(resolve(import.meta.dirname, relativePath), "utf8");
}

/** 取出单条选择器的声明块并折叠空白；断言针对声明本身，不依赖缩进与换行。 */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return "";
  const end = css.indexOf("}", start);
  if (end === -1) return "";
  return css.slice(start, end).replace(/\s+/gu, " ");
}

describe("SelectField 焦点契约", () => {
  const css = readModule("SelectField.module.css");

  it("展开态保留箭头旋转与面板展开，触发器不再叠加第二层强调外圈", () => {
    expect(ruleBody(css, '.root[data-open="1"] .chevron')).toContain("rotate(180deg)");
    expect(css).not.toMatch(/\.root\[data-open="1"\]\s+\.trigger\s*\{/u);
  });

  it("整条搜索行承担唯一焦点环，包含图标且内部输入不单独画 outline", () => {
    const focusRow = ruleBody(css, ".search:focus-within");
    expect(focusRow).toContain("inset 0 0 0 1px var(--accent)");
    expect(focusRow).toContain("0 0 0 3px var(--accent-soft)");
    expect(css).toMatch(
      /\.root\s+\.searchInput:focus,\s*\.root\s+\.searchInput:focus-visible\s*\{[^}]*outline:\s*none/s,
    );
  });
});

describe("StatePanel 密度契约", () => {
  const css = readModule("StatePanel.module.css");

  it("regular 保留页面级最小高度，compact 去掉它并用语义间距收紧内边距", () => {
    expect(ruleBody(css, ".root")).toContain("min-height: min(46vh, 360px)");
    const compact = ruleBody(css, '.root[data-density="compact"]');
    expect(compact).toContain("min-height: 0");
    expect(compact).not.toContain("46vh");
    expect(compact).toContain("gap: var(--sp-2)");
    expect(compact).toContain("padding: var(--sp-5) var(--sp-4)");
  });

  it("compact 规则位于静默态之后，紧凑静默加载也不保留大块最小高度", () => {
    expect(css.indexOf('.root[data-density="compact"]')).toBeGreaterThan(
      css.indexOf('.root[data-silent="1"] {'),
    );
  });
});
