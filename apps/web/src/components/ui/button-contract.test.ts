/// <reference types="node" />
/**
 * 按钮系统静态契约：组件用法 + 尺寸所有权棘轮。
 *
 * 覆盖无法由组件单测覆盖的部分：
 * - Button/IconButton/LinkButton/TableRowAction 是唯一按钮入口且没有 className 逃生口；
 * - 页面/feature 不得新增直接 `<button>`（存量文件进基线，只降不升）；
 * - 按钮高度/内边距只允许在 styles/controls.css 定义；管理台行内动作统一由
 *   TableRowAction 承载 28px 视觉高度（--row-action-h）；
 * - ActionBar 必须经共享组件渲染，不再直接写 `<button className="btn ...">`。
 *
 * 运行时视觉由隔离浏览器截图与最终门禁验证；本测试保证结构不再退化。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "..", "..");
const UI_DIR = join(SRC, "components", "ui");

/** 读取 `apps/web/src` 下的文本文件。 */
function read(relativePath: string): string {
  return readFileSync(join(SRC, relativePath), "utf8");
}

/** 去掉 CSS 注释，避免命中注释里的示例规则。 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
}

/** 递归列出目录下的指定扩展名文件（repo 相对 `apps/web/src` 路径）。 */
function filesUnder(relativeDirectory: string, extension: string): string[] {
  const results: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry);
      if (statSync(full).isDirectory()) visit(full);
      else if (full.endsWith(extension)) {
        results.push(relative(SRC, full).split("\\").join("/"));
      }
    }
  };
  visit(join(SRC, relativeDirectory));
  return results;
}

/** 取出 CSS 中所有“选择器 + 声明块”规则（不解析 @media 嵌套，够用且不误报）。 */
function cssRules(css: string): Array<{ selector: string; body: string }> {
  const source = stripComments(css);
  const rules: Array<{ selector: string; body: string }> = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    rules.push({ selector: match[1].trim(), body: match[2] });
  }
  return rules;
}

interface ButtonBaseline {
  note: string;
  directories: string[];
  files: string[];
}

const baseline = JSON.parse(
  readFileSync(join(UI_DIR, "button-legacy.baseline.json"), "utf8"),
) as ButtonBaseline;

describe("按钮组件是唯一入口", () => {
  it("四个组件与统一出口都存在，且被布局层消费", () => {
    for (const name of ["Button", "IconButton", "LinkButton", "TableRowAction"]) {
      expect(read(`components/ui/${name}.tsx`), `${name} 未实现`).toContain(`export function ${name}`);
      expect(read("components/ui/index.ts")).toContain(`./${name}"`);
    }
    const actionBar = read("components/layout/ActionBar.tsx");
    expect(actionBar).toContain('from "../ui/Button"');
    expect(actionBar).toContain('from "../ui/LinkButton"');
    expect(actionBar).not.toContain("<button");
    expect(actionBar).not.toContain("btn--primary btn--lg");
  });

  it("组件没有 className / style 逃生口，变体与尺寸只来自枚举", () => {
    for (const name of ["Button", "IconButton", "LinkButton", "TableRowAction"]) {
      const source = read(`components/ui/${name}.tsx`);
      expect(source, `${name} 不应提供 className 逃生口`).not.toContain("className?:");
      expect(source, `${name} 不应提供 style 逃生口`).not.toContain("style?:");
    }
    const button = read("components/ui/Button.tsx");
    for (const variant of ["primary", "secondary", "ghost", "danger", "link"]) {
      expect(button).toContain(`"${variant}"`);
    }
    for (const size of ["sm", "md", "lg"]) {
      expect(button).toContain(`"${size}"`);
    }
    // sm 与 link 由组件统一补命中区，不交给页面。
    expect(button).toContain('size === "sm" || variant === "link"');
    expect(button).toContain('"tap-target"');
  });

  it("IconButton 强制 aria-label（label 必填）且固定挂命中区", () => {
    const source = read("components/ui/IconButton.tsx");
    expect(source).toContain("label: string");
    expect(source).toContain("aria-label={label}");
    expect(source).toContain("from \"./IconButton.module.css\"");
    expect(source).toContain("`${styles.root} tap-target`");
  });

  it("TableRowAction 固定 28px 视觉高度与 44pt 命中区", () => {
    const source = read("components/ui/TableRowAction.tsx");
    expect(source).toContain("from \"./TableRowAction.module.css\"");
    expect(source).toContain("`${styles.root} tap-target`");
    expect(source).toContain('data-size="row"');
  });
});

describe("页面不再新增直接 <button>（棘轮只降不升）", () => {
  it("基线文件全部存在且均落在声明的页面目录内", () => {
    expect(baseline.files.length).toBeGreaterThan(0);
    for (const file of baseline.files) {
      expect(() => read(file), `基线文件已不存在：${file}`).not.toThrow();
      expect(
        baseline.directories.some((prefix) => file.startsWith(prefix)),
        `基线文件越界：${file}`,
      ).toBe(true);
    }
  });

  it("未进基线的页面/功能文件不得直接渲染原生按钮", () => {
    const allowed = new Set(baseline.files);
    const violations: string[] = [];
    for (const directory of baseline.directories) {
      for (const file of filesUnder(directory, ".tsx")) {
        if (/\.test\.tsx$/u.test(file)) continue;
        if (allowed.has(file)) continue;
        if (/<button\b/u.test(read(file))) violations.push(file);
      }
    }
    expect(violations, "新增页面必须使用 components/ui 的按钮组件").toEqual([]);
  });

  it("基线冻结：删除已迁移条目后数量只允许下降", () => {
    // 基线内容变化必须通过显式评审；这里锁住目录范围与文件数量上限。
    // 3 个已登记的合理例外（自定义覆盖层/整行操作/折叠标题）见基线 note，
    // 其余新增页面必须使用共享按钮组件，不得再扩基线。
    expect(baseline.directories).toEqual(["screens/", "features/", "admin/", "app/", "platform/"]);
    expect(baseline.files.length).toBeLessThanOrEqual(126);
  });
});

describe("按钮尺寸所有权", () => {
  /** 管理台表格/任务列表行内动作：统一由 TableRowAction 渲染，视图 CSS 不再覆盖按钮几何。 */
  const TABLE_ROW_ACTION_VIEWS = [
    "admin/views/cabinets/CabinetsView.tsx",
    "admin/views/catalog/CatalogView.tsx",
    "admin/views/containers/ContainersView.tsx",
    "admin/views/models/workbench-columns.tsx",
  ];

  it("controls.css 是 .btn 高度/内边距唯一来源，并消费 --button-h-* token", () => {
    const controls = read("styles/controls.css");
    const base = cssRules(controls).find((rule) => rule.selector === ".btn");
    expect(base?.body).toContain("height: var(--button-h-md)");
    expect(base?.body).toContain("padding: 0 var(--button-pad-md)");
    expect(base?.body).toContain("display: inline-flex");
    expect(base?.body).toContain("align-items: center");
    expect(base?.body).toContain("justify-content: center");
    expect(base?.body).toContain("gap: var(--button-gap)");
    expect(cssRules(controls).find((rule) => rule.selector === ".btn--sm")?.body).toContain(
      "height: var(--button-h-sm)",
    );
    expect(cssRules(controls).find((rule) => rule.selector === ".btn--lg")?.body).toContain(
      "height: var(--button-h-lg)",
    );
  });

  it("危险变体所有权从 desktop.css 收回共享控件层", () => {
    expect(read("styles/controls.css")).toContain(".btn--danger {");
    expect(read("styles/controls.css")).toContain(".btn--danger-ghost {");
    expect(read("styles/desktop.css")).not.toContain(".btn--danger");
  });

  it("除 controls.css 外，任何 CSS 不得改写 .btn 高度", () => {
    const allowedFiles = new Set(["styles/controls.css", "admin/styles/base.css"]);
    const violations: string[] = [];
    for (const file of filesUnder("", ".css")) {
      if (allowedFiles.has(file)) continue;
      for (const rule of cssRules(read(file))) {
        if (!/(^|[\s,])\.btn(?:--[\w-]+)?(?:[\s,:.]|$)/u.test(rule.selector)) continue;
        if (!/(?:^|[\s;])height\s*:/u.test(rule.body)) continue;
        violations.push(`${file} → ${rule.selector}`);
      }
    }
    expect(violations, "页面 CSS 不得改写按钮高度").toEqual([]);
  });

  it("页面/feature CSS 不得复写按钮对齐/背景/显示方式（新代码契约）", () => {
    const allowed = new Set([
      "styles/controls.css",
      "styles/layout-primitives.css",
      "admin/styles/base.css",
    ]);
    const violations: string[] = [];
    for (const file of filesUnder("", ".css")) {
      if (allowed.has(file)) continue;
      for (const rule of cssRules(read(file))) {
        if (!/(^|[\s,])\.btn(?:--[\w-]+)?(?:[\s,:.]|$)/u.test(rule.selector)) continue;
        const forbidden = ["display", "align-items", "justify-content", "background"].filter(
          (property) => new RegExp(`(?:^|[\\s;])${property}\\s*:`, "u").test(rule.body),
        );
        if (forbidden.length > 0) {
          violations.push(`${file} → ${rule.selector}（${forbidden.join(", ")}）`);
        }
      }
    }
    expect(violations, "按钮对齐/背景必须由 controls.css 的基类统一").toEqual([]);
  });

  it("管理台行内动作统一使用 TableRowAction（28px 视觉 / 44pt 命中区）", () => {
    for (const file of TABLE_ROW_ACTION_VIEWS) {
      expect(read(file), `${file} 应使用 TableRowAction`).toContain("<TableRowAction");
    }

    // 28px 只来自 --row-action-h；视图 CSS 不得再为任何 .btn 写行内高度覆盖。
    const overrides: string[] = [];
    for (const file of filesUnder("admin/styles", ".css")) {
      for (const rule of cssRules(read(file))) {
        if (!rule.selector.endsWith(".btn")) continue;
        if (/(^|\n)\s*height:\s*28px;/u.test(rule.body)) overrides.push(file);
      }
    }
    expect(overrides, "视图 CSS 不得覆盖 .btn 行内高度").toEqual([]);
    expect(read("admin/app/tokens.css")).toContain("--adm-row-action-h: var(--row-action-h)");
    expect(read("components/ui/TableRowAction.module.css")).toContain("height: var(--row-action-h)");
  });
});
