/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss, tokenValue as resolvedTokenValue } from "./token-source";

/**
 * 字体角色矩阵与控件几何的静态契约。
 *
 * 权威规范：docs/design/typography-and-controls.md。
 * 运行时实际 computed 值由 apps/web/scripts/typography-system-shots.mjs 采集；
 * 这里锁定「角色 → token → 组件」的唯一映射，防止页面重新写回散落字号。
 */
const SRC = resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return readFileSync(join(SRC, relativePath), "utf8");
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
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

/** 取以 selector 开头的选择器组（支持逗号分组）的声明块。 */
function groupedRule(css: string, selector: string): string {
  const source = stripComments(css);
  const index = source.indexOf(selector);
  if (index === -1) return "";
  const start = source.lastIndexOf("\n", index) + 1;
  const brace = source.indexOf("{", index);
  const end = source.indexOf("}", brace);
  if (brace === -1 || end === -1) return "";
  return source.slice(start, end).replace(/\s+/gu, " ");
}

function tokenValue(css: string, name: string): string {
  const match = stripComments(css).match(new RegExp(`${name}:\\s*([^;]+);`, "u"));
  if (!match) throw new Error(`缺少 token ${name}`);
  return match[1].replace(/\s+/gu, " ").trim();
}

describe("角色矩阵是页面的唯一字号入口", () => {
  const tokens = readTokenCss();

  it("角色缩写指向既有语义阶梯，不产生第二套字号", () => {
    expect(tokenValue(tokens, "--type-display")).toBe("var(--t-display)");
    expect(tokenValue(tokens, "--type-page-title")).toBe("var(--t-title-1)");
    expect(tokenValue(tokens, "--type-nav-title")).toBe("var(--t-headline)");
    expect(tokenValue(tokens, "--type-dialog-title")).toBe("var(--t-title-3)");
    expect(tokenValue(tokens, "--type-section-title")).toBe("var(--t-title-3)");
    expect(tokenValue(tokens, "--type-card-title")).toBe(
      "var(--weight-semibold) var(--text-headline)/var(--leading-headline) var(--font-ui)",
    );
    expect(tokenValue(tokens, "--type-field-label")).toBe("var(--t-label)");
    expect(tokenValue(tokens, "--type-control-text")).toBe("var(--t-control)");
    expect(tokenValue(tokens, "--type-body")).toBe("var(--t-body)");
    expect(tokenValue(tokens, "--type-caption")).toBe("var(--t-caption)");
    expect(tokenValue(tokens, "--type-badge")).toBe("var(--t-badge)");
    expect(tokenValue(tokens, "--type-tab")).toBe("var(--t-tab)");
  });

  it("八级角色矩阵：七种字号、八组行高/字重唯一映射", () => {
    const allowed = new Set([12, 14, 16, 17, 18, 24, 28]);
    const levels: Array<[string, string, number, number]> = [
      ["--text-display", "--leading-display", 28, 34],
      ["--text-title-1", "--leading-title-1", 24, 30],
      ["--text-title-3", "--leading-title-3", 18, 24],
      ["--text-headline", "--leading-headline", 17, 22],
      ["--text-body", "--leading-body", 16, 23],
      ["--text-control", "--leading-control", 16, 23],
      ["--text-label", "--leading-label", 14, 19],
      ["--text-caption", "--leading-caption", 12, 16],
      ["--text-badge", "--leading-badge", 12, 14],
    ];
    for (const [sizeName, leadingName, size, lineHeight] of levels) {
      expect(resolvedTokenValue(sizeName), sizeName).toBe(`${size}px`);
      expect(resolvedTokenValue(leadingName), leadingName).toBe(`${lineHeight}px`);
      expect(allowed.has(size), `${sizeName} 出现集合外字号 ${size}`).toBe(true);
    }
    // 兼容别名必须指向同一级别，不产生第二套字号/行高。
    expect(resolvedTokenValue("--text-display-wide")).toBe("28px");
    expect(resolvedTokenValue("--leading-display-wide")).toBe("34px");
    expect(resolvedTokenValue("--text-title-2")).toBe("18px");
    expect(resolvedTokenValue("--leading-title-2")).toBe("24px");
    expect(resolvedTokenValue("--text-callout")).toBe("16px");
    expect(resolvedTokenValue("--leading-callout")).toBe("23px");
    expect(resolvedTokenValue("--text-subhead")).toBe("14px");
    expect(resolvedTokenValue("--leading-subhead")).toBe("19px");
    expect(resolvedTokenValue("--text-footnote")).toBe("12px");
    expect(resolvedTokenValue("--leading-footnote")).toBe("16px");
    expect(resolvedTokenValue("--text-tab")).toBe("12px");
    expect(resolvedTokenValue("--leading-tab")).toBe("14px");
    expect(tokenValue(tokens, "--type-value")).toContain("var(--text-body)");
    expect(tokenValue(tokens, "--type-value")).toContain("var(--weight-medium)");
    expect(tokenValue(tokens, "--type-table-cell")).toContain("var(--text-label)");
    expect(tokenValue(tokens, "--type-table-header")).toContain("var(--text-badge)");
    expect(tokenValue(tokens, "--type-button")).toContain("var(--text-control)");
    expect(tokenValue(tokens, "--type-chip")).toContain("var(--text-label)");
    // 原始层不得再保留 10/11/13/15/20/30 等中间档字号。
    expect(tokens).not.toMatch(/--p-fs-(?:10|11|13|15|20|30):/u);
    expect(tokens).not.toMatch(/--p-lh-(?:12|18|20|21|26|32|36):/u);
    expect(tokens).not.toMatch(/--p-fs-10:/u);
  });

  it("每个角色都有成对字距，组件不得各写 letter-spacing", () => {
    for (const name of [
      "page-title",
      "nav-title",
      "dialog-title",
      "section-title",
      "card-title",
      "field-label",
      "control-text",
      "body",
      "value",
      "caption",
      "table-header",
      "table-cell",
      "button",
      "chip",
      "tab",
    ]) {
      expect(tokens, `缺少 --tracking-role-${name}`).toContain(`--tracking-role-${name}:`);
    }
  });

  it("页面标题不再按宽屏改字号；宽屏只改布局", () => {
    const wide = read("styles/layout-wide.css");
    expect(wide).not.toContain(".page-head__title");
  });
});

describe("核心组件消费固定角色", () => {
  const pageHead = read("styles/page-head.css");
  const blocks = read("styles/layout-primitives.css");
  const fields = read("styles/fields.css");
  const controls = read("styles/controls.css");
  const dialog = read("components/desktop/Dialog.module.css");
  const inspector = read("components/desktop/Inspector.module.css");
  const dataTable = read("components/desktop/DataTable.module.css");
  const adminBase = read("admin/styles/base.css");
  const adminShell = read("admin/styles/shell.css");
  const itemsModule = read("components/screens/AdminItems.module.css");

  it("页面/对话框/区块/卡片/字段标签/控件/按钮/chip/表格角色一一对应", () => {
    expect(ruleBody(pageHead, ".page-head__title")).toContain("font: var(--type-page-title)");
    expect(ruleBody(dialog, ".title")).toContain("font: var(--type-dialog-title)");
    expect(ruleBody(inspector, ".sectionTitle")).toContain("font: var(--type-section-title)");
    expect(ruleBody(adminBase, ".adm-inspector-editor__title")).toContain(
      "font: var(--type-section-title)",
    );
    expect(ruleBody(blocks, ".form-block__title")).toContain("font: var(--type-card-title)");
    expect(ruleBody(blocks, ".form-field__label")).toContain("font: var(--type-field-label)");
    expect(groupedRule(fields, ".form-input")).toContain("font: var(--type-control-text)");
    expect(ruleBody(controls, ".btn")).toContain("font: var(--type-button)");
    expect(ruleBody(controls, ".chip")).toContain("font: var(--type-chip)");
    expect(ruleBody(dataTable, ".cell")).toContain("font: var(--type-table-cell)");
    expect(ruleBody(dataTable, ".cellHead")).toContain("font: var(--type-table-header)");
  });

  it("只读事实值与表单标签使用不同角色", () => {
    expect(ruleBody(blocks, ".settings-row__value")).toContain("font: var(--type-value)");
    expect(ruleBody(blocks, ".settings-row__label")).toContain("font: var(--type-field-label)");
    expect(ruleBody(read("styles/primitives.css"), ".meta-row__value")).toContain(
      "font: var(--type-value)",
    );
    expect(ruleBody(read("styles/primitives.css"), ".meta-row__label")).toContain(
      "font: var(--type-field-label)",
    );
  });

  it("管理台与客户端共享 body 角色，后台只改密度/间距", () => {
    expect(ruleBody(adminBase, ".adm-console")).toContain("font: var(--type-body)");
    expect(ruleBody(adminShell, ".adm-header__title")).toContain("font: var(--type-page-title)");
    // 物品视图的组件内排版角色随视觉归属迁入组件 Module；视图文件只保留布局。
    expect(ruleBody(itemsModule, ".inspectorName")).toContain("font: var(--type-dialog-title)");
    expect(ruleBody(itemsModule, ".fieldLabel")).toContain("font: var(--type-field-label)");
  });

  it("管理台八级上下文矩阵：基准 14px、最小 11px、无 10px 常规字号", () => {
    const consoleBlock = ruleBody(adminBase, ".adm-console");
    const adminLevels: Array<[string, string]> = [
      ["--type-display", "700 24px/32px"],
      ["--type-page-title", "700 21px/27px"],
      ["--type-section-title", "600 16px/22px"],
      ["--type-dialog-title", "600 16px/22px"],
      ["--type-nav-title", "600 15px/20px"],
      ["--type-card-title", "600 15px/20px"],
      ["--type-body", "400 14px/20px"],
      ["--type-value", "500 14px/20px"],
      ["--type-control-text", "400 14px/20px"],
      ["--type-field-label", "500 12px/17px"],
      ["--type-chip", "500 12px/17px"],
      ["--type-caption", "400 11px/16px"],
      ["--type-table-header", "600 11px/16px"],
      ["--type-table-cell", "500 12px/17px"],
      ["--type-badge", "600 11px/16px"],
      ["--type-tab", "600 11px/16px"],
    ];
    for (const [name, value] of adminLevels) {
      expect(consoleBlock, `管理台角色 ${name}`).toContain(`${name}: ${value}`);
    }
    // 10px 不再作为管理台常规 Badge/Tab/Keycap 字号；最小组级为 11px。
    expect(consoleBlock).not.toContain("--text-badge: 10px");
    expect(consoleBlock).not.toContain("--text-tab: 10px");
    expect(consoleBlock).not.toMatch(/--(?:type-|t-)(?:badge|tab):[^;]*10px/u);
    expect(consoleBlock).toContain("--text-badge: 11px");
    expect(consoleBlock).toContain("--text-tab: 11px");
    // 客户端上下文基准不随之改变；角色仍由语义阶梯组合，不写第二套字号。
    const tokens = readTokenCss();
    expect(resolvedTokenValue("--text-body")).toBe("16px");
    expect(tokens).toContain("--type-body: var(--t-body)");
  });

  it("PC 应用与手机/平板消费同一套角色档位，不再按上下文缩放字号", () => {
    const wide = read("styles/layout-wide.css");
    const desktopBlock = ruleBody(wide, ".app--desktop");
    // 只有基准字号，不再覆盖 --text-* / --type-*：桌面密度只由布局与间距表达。
    expect(desktopBlock).toContain("font-size: var(--text-body)");
    expect(desktopBlock).not.toContain("--type-body:");
    expect(desktopBlock).not.toContain("--text-body:");
    expect(resolvedTokenValue("--text-body")).toBe("16px");
  });

  it("桌面 L1 不再写死字号数字", () => {
    for (const [name, css] of [
      ["components/desktop/Dialog.module.css", dialog],
      ["components/desktop/Inspector.module.css", inspector],
      ["components/desktop/DataTable.module.css", dataTable],
      ["admin/styles/base.css", adminBase],
      ["admin/styles/shell.css", adminShell],
    ] as const) {
      expect(stripComments(css), `${name} 出现字面 font px`).not.toMatch(/font:\s*\d/u);
    }
  });
});

describe("表单与控件的几何规则", () => {
  const tokens = readTokenCss();
  const blocks = read("styles/layout-primitives.css");
  const fields = read("styles/fields.css");
  const dialog = read("components/desktop/Dialog.module.css");
  const dataTable = read("components/desktop/DataTable.module.css");
  const items = read("admin/styles/views/items.css");
  const editor = read("admin/views/items/ItemEditorFields.tsx");

  it("控件高度、短字段宽度与表单节奏使用 token", () => {
    expect(resolvedTokenValue("--control-h")).toBe("44px");
    expect(resolvedTokenValue("--field-inline-w")).toBe("160px");
    expect(resolvedTokenValue("--field-short-w")).toBe("252px");
    expect(tokenValue(tokens, "--field-label-gap")).toBe("var(--sp-2)");
    expect(tokenValue(tokens, "--form-row-gap")).toBe("var(--sp-4)");
    expect(tokenValue(tokens, "--form-group-gap")).toBe("var(--sp-6)");
  });

  it("主字段整行、次字段两列等宽、短字段成对且不拉满", () => {
    expect(ruleBody(items, ".adm-form__row")).toContain(
      "grid-template-columns: repeat(2, minmax(0, 1fr))",
    );
    expect(ruleBody(items, ".adm-form__row")).toContain("gap: var(--form-row-gap)");
    const shortRow = ruleBody(items, ".adm-form__row--short");
    expect(shortRow).toContain("var(--field-short-w)");
    expect(shortRow).toContain("max-width: calc(var(--field-short-w) * 2 + var(--form-row-gap))");
    expect(editor).toContain('className="adm-form__row adm-form__row--short"');
    expect(editor).toContain('className="field-affix"');
    expect(editor).toContain('className="field-affix__input"');
    expect(editor).toContain("<div className=\"form-block__body\">");
  });

  it("标签→控件、字段组间距归 L1，页面不得各写", () => {
    expect(ruleBody(blocks, ".form-field")).toContain("gap: var(--field-label-gap)");
    expect(ruleBody(blocks, ".form-block")).toContain("gap: var(--form-row-gap)");
    expect(ruleBody(blocks, ".form-block")).toContain("padding-top: var(--form-group-gap)");
  });

  it("双列 Dialog 等宽、32 间距、24 内边距", () => {
    expect(ruleBody(dialog, ".bodySplit")).toContain(
      "grid-template-columns: repeat(2, minmax(0, 1fr))",
    );
    expect(ruleBody(dialog, ".bodySplit")).toContain("gap: var(--sp-8)");
    expect(ruleBody(dialog, ".body")).toContain("padding: var(--sp-6)");
    expect(ruleBody(dialog, ".head")).toContain("padding: var(--sp-6) var(--sp-6) var(--sp-4)");
  });

  it("输入、按钮、行高等控件尺寸有唯一来源", () => {
    expect(groupedRule(fields, ".form-input")).toContain("min-height: var(--control-h)");
    expect(ruleBody(read("styles/controls.css"), ".btn")).toContain("height: var(--button-h-md)");
    expect(ruleBody(read("styles/controls.css"), ".btn--sm")).toContain("height: var(--button-h-sm)");
    expect(ruleBody(read("styles/controls.css"), ".chip")).toContain("height: var(--chip-h)");
    expect(ruleBody(dataTable, ".row")).toContain("min-height: var(--adm-table-row-h)");
  });

  it("同一行字段控件顶边对齐，提示行不把控件向下推", () => {
    // 同行两个 FormField 的高度由最高者决定；stretch 会把多出的高度摊进较矮字段的
    // 标签行/控件行，提示行数不同时控件顶边相差 22–25px。必须显式从顶部排布。
    expect(ruleBody(blocks, ".form-field")).toContain("align-content: start");
  });
});
