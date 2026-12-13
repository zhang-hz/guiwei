// @vitest-environment jsdom
/// <reference types="node" />
/**
 * Chip 测试：可筛选/切换语义、只读 Tag 语义与 Tag 紧凑几何契约。
 *
 * 断言口径来自 `docs/design/components.md`：
 * - Chip=可筛选/切换，交互态必须是原生 button 且始终有 `aria-pressed`；
 * - 只读 Tag 语义用 `readOnly`，渲染 span，不可聚焦、无 `aria-pressed`、忽略点击，
 *   不再用 disabled button 伪装只读展示；
 * - Tag 与筛选 Chip 尺寸区分：Tag 高度由 Label/Cell 行高 + 2px 内边距派生（约 21–23px），
 *   筛选 Chip 保持 32px 点击目标，Badge 保持 22px 状态几何。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Chip } from "./Chip";

afterEach(cleanup);

/** 转义正则元字符，供从原始 CSS 中提取单条规则块。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** 读取原始样式表里某个单选择器的声明块（去掉注释；控件样式没有嵌套规则）。 */
function ruleBody(css: string, selector: string): string {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  const match = new RegExp(`${escapeRegExp(selector)}\\s*\\{([^}]*)\\}`, "u").exec(stripped);
  return match?.[1] ?? "";
}

const CONTROLS_CSS = readFileSync(resolve(import.meta.dirname, "../../styles/controls.css"), "utf8");
const PRIMITIVES_CSS = readFileSync(
  resolve(import.meta.dirname, "../../styles/primitives.css"),
  "utf8",
);

describe("Chip（筛选/切换）", () => {
  it("交互态是 toggle button，aria-pressed 表达选中", () => {
    const onClick = vi.fn();
    render(
      <Chip tone="tinted" active onClick={onClick} testId="chip-status">
        待审核
      </Chip>,
    );

    const chip = screen.getByTestId("chip-status");
    expect(chip.tagName.toLowerCase()).toBe("button");
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("未选中的交互 chip 仍输出 aria-pressed=false", () => {
    render(
      <Chip onClick={() => undefined} testId="chip-a">
        全部
      </Chip>,
    );

    expect(screen.getByTestId("chip-a").getAttribute("aria-pressed")).toBe("false");
  });

  it("禁用态保持可识别：disabled 且 aria-pressed 仍在", () => {
    render(
      <Chip disabled onClick={() => undefined} testId="chip-disabled">
        已停用
      </Chip>,
    );

    const chip = screen.getByTestId("chip-disabled") as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
    expect(chip.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Chip readOnly（Tag 只读语义）", () => {
  it("渲染 span：不可聚焦、无 aria-pressed、无原 button", () => {
    render(
      <Chip readOnly testId="tag-category">
        厨房
      </Chip>,
    );

    const tag = screen.getByTestId("tag-category");
    expect(tag.tagName.toLowerCase()).toBe("span");
    expect(tag.getAttribute("data-readonly")).toBe("true");
    expect(tag.hasAttribute("aria-pressed")).toBe(false);
    expect(tag.hasAttribute("tabindex")).toBe(false);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("忽略 onClick：只读标签不承载动作", () => {
    const onClick = vi.fn();
    render(
      <Chip readOnly onClick={onClick} testId="tag-wood">
        木质
      </Chip>,
    );

    fireEvent.click(screen.getByTestId("tag-wood"));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("沿用 tone 与 icon，和筛选 chip 共享胶囊语言但带只读类", () => {
    render(
      <Chip readOnly tone="accent" icon="grid" testId="tag-scope">
        系统
      </Chip>,
    );

    const tag = screen.getByTestId("tag-scope");
    expect(tag.className).toContain("chip--accent");
    expect(tag.className).toContain("chip--readonly");
    expect(tag.querySelector("svg")).toBeTruthy();
  });
});

describe("Chip 兼容", () => {
  it("未传 onClick 且未声明 readOnly 时保持既有 disabled button 行为", () => {
    render(<Chip testId="chip-legacy">旧展示</Chip>);

    const chip = screen.getByTestId("chip-legacy") as HTMLButtonElement;
    expect(chip.tagName.toLowerCase()).toBe("button");
    expect(chip.disabled).toBe(true);
  });
});

describe("Tag 紧凑几何契约", () => {
  it("Tag 高度由 Label/Cell 行高 + 2px 内边距派生，不再占 32px 点击框", () => {
    const readonly = ruleBody(CONTROLS_CSS, ".chip--readonly");

    expect(readonly).toContain("height: auto");
    expect(readonly).toContain("min-height: 0");
    expect(readonly).toContain("padding: 2px 8px");
    expect(readonly).toContain("font: var(--type-table-cell)");
    expect(readonly).toContain("letter-spacing: var(--tracking-role-table-cell)");
    // 父级 flex 行（如卡片标签行）的 stretch 不得把 Tag 拉回 32px 点击框。
    expect(readonly).toContain("flex: none");
    expect(readonly).toContain("align-self: center");
    // 保留可见边界与标签底色：标签必须仍被识别为标签，而不是普通文字。
    expect(readonly).toContain("box-shadow: inset 0 0 0 1px var(--field-border)");
    expect(readonly).toContain("background: var(--surface-2)");
    // 字号只来自角色 token，不允许在组件里写任意 font-size 档位。
    expect(readonly).not.toMatch(/font-size:/u);
  });

  it("筛选 Chip 保持 32px 点击目标与既有几何", () => {
    const chip = ruleBody(CONTROLS_CSS, ".chip");

    expect(chip).toContain("height: var(--chip-h)");
    expect(chip).toContain("padding: 0 13px");
    expect(chip).toContain("font: var(--type-chip)");
  });

  it("Badge 保持 22px 状态几何：状态/标签/筛选三种尺寸互不借用", () => {
    const badge = ruleBody(PRIMITIVES_CSS, ".badge");

    expect(badge).toContain("height: 22px");
    expect(badge).toContain("font: var(--type-badge)");
  });
});
