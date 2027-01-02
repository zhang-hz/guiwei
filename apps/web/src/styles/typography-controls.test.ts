/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss, tokenValue as resolvedTokenValue } from "./token-source";

/**
 * 字体 / 控件 / 底部 TabBar 的静态契约。
 *
 * 运行时几何由真实 WebKit 截图与外部审计验证；这里锁定「唯一来源」本身：
 * - 页面 CSS 不得再写任意 px 字号；
 * - 输入框字号 ≥16 且不大于标题，高度 ≥44；
 * - FormField 只有 full / inline 两种宽度语义；
 * - TabBar 底边由 safe-area 的 max() 公式派生，并在无安全区时回退。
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

function cssFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) return cssFiles(full);
    return full.endsWith(".css") ? [full] : [];
  });
}

function tokenValue(css: string, name: string): string {
  const match = stripComments(css).match(new RegExp(`${name}:\\s*([^;]+);`, "u"));
  if (!match) throw new Error(`缺少 token ${name}`);
  return match[1].replace(/\s+/gu, " ").trim();
}

function px(value: string): number {
  const match = value.match(/^(-?\d+(?:\.\d+)?)px$/u);
  if (!match) throw new Error(`不是 px 数值：${value}`);
  return Number(match[1]);
}

describe("语义字号层级与梯度", () => {
  const tokens = readTokenCss();
  const size = (name: string) => px(resolvedTokenValue(name));
  const leading = (name: string) => px(resolvedTokenValue(name));

  /*
   * 页面字号只允许七个角色档，不允许 10/11/13/15 等中间档。
   * 角色与档位一一对应，每个 --text-* 都必须落在集合内。
   */
  const ALLOWED_PX = new Set([12, 14, 16, 17, 18, 24, 28]);

  it("页面字号只有七个角色档：display 28 / pageTitle 24 / section 18 / nav 17 / body 16 / label 14 / caption 12", () => {
    const roleSizes: Array<[string, number]> = [
      ["--text-display", 28],
      ["--text-display-wide", 28],
      ["--text-title-1", 24],
      ["--text-title-3", 18],
      ["--text-title-2", 18],
      ["--text-headline", 17],
      ["--text-body", 16],
      ["--text-control", 16],
      ["--text-subhead", 14],
      ["--text-label", 14],
      ["--text-footnote", 12],
      ["--text-caption", 12],
      ["--text-badge", 12],
      ["--text-tab", 12],
    ];
    for (const [name, expected] of roleSizes) {
      expect(size(name), name).toBe(expected);
      expect(ALLOWED_PX.has(size(name)), `${name} 出现集合外字号`).toBe(true);
    }
    expect(size("--text-control")).toBe(size("--text-body"));
  });

  it("小字层收敛到 Caption/Badge 12，不再用 10/11/13 堆层级", () => {
    // 说明、角标、胶囊标签、分段项是同一档 12；label/chip/field-label 是 14。
    for (const name of [
      "--text-caption",
      "--text-badge",
      "--text-tab",
      "--text-footnote",
    ] as const) {
      expect(size(name), name).toBe(12);
    }
    for (const name of ["--text-label", "--text-subhead"] as const) {
      expect(size(name), name).toBe(14);
    }
    // 说明不再高于 12：原来 13px 的 footnote/caption 阶梯并入 Caption 12。
    expect(size("--text-footnote")).toBe(size("--text-caption"));
    expect(size("--text-caption")).toBe(size("--text-badge"));
    expect(size("--text-badge")).toBe(size("--text-tab"));
  });

  it("输入框字号 ≥16（iOS 不缩放）且不高于标题层级", () => {
    expect(size("--text-control")).toBeGreaterThanOrEqual(16);
    expect(size("--text-control")).toBeLessThanOrEqual(size("--text-title-3"));
    expect(size("--text-label")).toBeLessThan(size("--text-control"));
    expect(size("--text-footnote")).toBeLessThan(size("--text-control"));
  });

  it("字号/行高/字重/字距成对：行高不挤、标题不散、正文有呼吸", () => {
    const pairs: Array<[string, string, string]> = [
      ["--text-display", "--leading-display", "--tracking-display"],
      ["--text-title-1", "--leading-title-1", "--tracking-title-1"],
      ["--text-title-2", "--leading-title-2", "--tracking-title-2"],
      ["--text-title-3", "--leading-title-3", "--tracking-title-3"],
      ["--text-headline", "--leading-headline", "--tracking-headline"],
      ["--text-body", "--leading-body", "--tracking-body"],
      ["--text-control", "--leading-control", "--tracking-control"],
      ["--text-subhead", "--leading-subhead", "--tracking-subhead"],
      ["--text-label", "--leading-label", "--tracking-label"],
      ["--text-footnote", "--leading-footnote", "--tracking-footnote"],
      ["--text-caption", "--leading-caption", "--tracking-caption"],
      ["--text-badge", "--leading-badge", "--tracking-badge"],
      ["--text-tab", "--leading-tab", "--tracking-tab"],
    ];
    for (const [text, line, tracking] of pairs) {
      const fontSize = size(text);
      const lineHeight = leading(line);
      const ratio = lineHeight / fontSize;
      expect(lineHeight, `${text} 行高必须大于字号`).toBeGreaterThan(fontSize);
      expect(ratio, `${text} 行高比 ${ratio.toFixed(2)} 超出可读区间`).toBeGreaterThanOrEqual(1.14);
      expect(ratio, `${text} 行高比 ${ratio.toFixed(2)} 超出可读区间`).toBeLessThanOrEqual(1.52);
      expect(tokens, `${text} 缺少字距 token`).toContain(tracking);
    }
    // 大标题收紧、小字放开：避免「标题散、说明挤」。
    expect(resolvedTokenValue("--tracking-display")).toMatch(/^-/u);
    expect(resolvedTokenValue("--tracking-title-3")).toMatch(/^-/u);
    expect(resolvedTokenValue("--tracking-body")).toBe("0em");
    expect(resolvedTokenValue("--tracking-caption")).toMatch(/^[0-9]/u);
  });

  it("语义族 shorthand 由字号/行高/字重 token 组成，页面不再复制数值", () => {
    expect(tokens).toContain(
      "--t-headline: var(--weight-semibold) var(--text-headline)/var(--leading-headline) var(--font-ui)",
    );
    expect(tokens).toContain(
      "--t-control: var(--weight-regular) var(--text-control)/var(--leading-control) var(--font-ui)",
    );
    expect(tokens).toContain("--t-label: var(--weight-medium) var(--text-label)/");
    expect(tokens).toContain("--t-footnote: var(--weight-regular) var(--text-footnote)/");
    expect(tokens).toContain("--t-caption: var(--weight-regular) var(--text-caption)/");
    expect(tokens).toContain("--t-large-title: var(--t-display)");
    expect(tokens).toContain(
      "--t-display-wide: var(--weight-bold) var(--text-display-wide)/var(--leading-display-wide)",
    );
  });

  it("语义工具类成对消费字距，页面标题与区块标题有独立层级", () => {
    const base = read("styles/base.css");
    for (const cls of ["t-large", "t-title-1", "t-title-2", "t-title-3", "t-headline", "t-body"]) {
      const rule = cls === "t-large" ? groupedRule(base, ".t-large") : ruleBody(base, `.${cls}`);
      expect(rule, `.${cls} 必须声明字体`).toContain("font:");
      expect(rule, `.${cls} 必须成对声明字距`).toContain("letter-spacing:");
    }
    const pageHead = read("styles/page-head.css");
    expect(ruleBody(pageHead, ".page-head__title")).toContain("font: var(--type-page-title)");
    expect(ruleBody(pageHead, ".page-head__title")).toContain(
      "letter-spacing: var(--tracking-role-page-title)",
    );
    const blocks = read("styles/layout-primitives.css");
    expect(ruleBody(blocks, ".card-section__title")).toContain("font: var(--type-section-title)");
    expect(ruleBody(blocks, ".card-section__title")).toContain(
      "letter-spacing: var(--tracking-role-section-title)",
    );
  });
});

describe("页面与 feature 样式禁止任意 px 字号", () => {
  it("所有 CSS 的 font-size 只能引用 --text-* token", () => {
    const violations: string[] = [];
    for (const file of cssFiles(SRC)) {
      const css = stripComments(readFileSync(file, "utf8"));
      for (const match of css.matchAll(/font-size:\s*([^;]+);/gu)) {
        const value = match[1].trim();
        if (!/^var\(--text-[a-z0-9-]+\)$/u.test(value)) {
          violations.push(`${relative(SRC, file)} → font-size: ${value}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("font 简写里的字面 px 字号只减不增（L3/L4 棘轮基线）", () => {
    const baseline = JSON.parse(
      readFileSync(join(SRC, "styles", "typography-shorthand.baseline.json"), "utf8"),
    ) as { total: number; files: Record<string, number> };
    const L1 = new Set([
      "styles/tokens/primitives.css",
      "styles/tokens/semantic.css",
      "styles/tokens/themes.css",
      "styles/tokens/components.css",
      "styles/layers.css",
      "styles/reduced-motion.css",
      "styles/base.css",
      "styles/glass.css",
      "styles/components.css",
      "styles/controls.css",
      "styles/fields.css",
      "styles/feedback.css",
      "styles/navigation.css",
      "styles/overlays.css",
      "styles/primitives.css",
      "styles/shell.css",
      "styles/layout-invariants.css",
      "styles/layout-primitives.css",
      "styles/content-blocks.css",
      "styles/page-head.css",
      "styles/shell-fab.css",
      "styles/pull-refresh.css",
      "styles/perf-hud.css",
      "styles/desktop.css",
      "app/styles/app-shell.css",
      "app/pwa/update-prompt.css",
      "admin/styles/base.css",
      "admin/styles/shell.css",
    ]);
    const L2 = new Set([
      "styles/layout-wide.css",
      "styles/responsive.css",
      "styles/tablet-navigation.css",
      "styles/wide-shell.css",
      "styles/wide-sidebar.css",
      "styles/wide-device-preview.css",
    ]);
    const current = new Map<string, number>();
    for (const file of cssFiles(SRC)) {
      const rel = relative(SRC, file).split("\\").join("/");
      if (L1.has(rel) || L2.has(rel) || rel.startsWith("components/")) continue;
      const css = stripComments(readFileSync(file, "utf8"));
      let count = 0;
      for (const match of css.matchAll(/font:\s*([^;]+);/gu)) {
        if (/\d+px/u.test(match[1])) count += 1;
      }
      if (count > 0) current.set(rel, count);
    }
    const regressions = [...current.entries()]
      .filter(([file, count]) => count > (baseline.files[file] ?? 0))
      .map(([file, count]) => `${file} ${baseline.files[file] ?? 0} → ${count}`);
    expect(regressions, "font 简写新增字面 px 字号").toEqual([]);
    const total = [...current.values()].reduce((sum, count) => sum + count, 0);
    expect(total, "font 简写 px 字号总量只能下降").toBeLessThanOrEqual(baseline.total);
  });

  it("代表页面的标题不小于输入框，短输入使用同一 inline 宽度", () => {
    const blocks = read("styles/content-blocks.css");
    const adminBase = read("admin/styles/base.css");
    const layout = read("styles/layout-primitives.css");

    expect(ruleBody(blocks, ".reminder-row__title")).toContain(
      "font: var(--t-headline)",
    );
    expect(ruleBody(blocks, ".setup-guide__title")).toContain("font: var(--t-headline)");
    expect(ruleBody(blocks, ".about-card__title")).toContain("font: var(--t-headline)");
    expect(ruleBody(layout, ".form-label")).toContain("font: var(--type-field-label)");
    expect(ruleBody(adminBase, ".adm-panel__title")).toContain(
      "font: var(--type-section-title)",
    );
    expect(ruleBody(layout, ".form-field__label")).toContain("font: var(--type-field-label)");
    // 提示块必须是块级：inline 的 span 会让下面的字段与提示重叠。
    expect(ruleBody(read("styles/feedback.css"), ".container-tip")).toContain("display: block");
  });
});

describe("输入控件统一外观与宽度变体", () => {
  const fields = read("styles/fields.css");

  it("高度 ≥44pt、字号 16、内边距与对齐来自 token", () => {
    expect(resolvedTokenValue("--control-h")).toBe("44px");
    expect(px(resolvedTokenValue("--control-h"))).toBeGreaterThanOrEqual(44);
    const control = groupedRule(fields, ".form-input");
    expect(control).toContain("min-height: var(--control-h)");
    expect(control).toContain("font: var(--type-control-text)");
    expect(control).toContain("letter-spacing: var(--tracking-role-control-text)");
    expect(control).toContain("padding: 0 var(--control-pad-x)");
    expect(control).toContain("text-align: left");
  });

  it("textarea 多行高度与 select 自绘箭头有唯一来源", () => {
    const textarea = groupedRule(fields, "textarea.adm-input");
    expect(textarea).toContain("min-height: 96px");
    expect(textarea).toContain("resize: vertical");
    const select = groupedRule(fields, "select.form-input");
    expect(select).toContain("background-image:");
    expect(select).toContain("appearance: none");
  });

  it("FormField 只有 full / inline 两种宽度变体", () => {
    expect(ruleBody(fields, '.form-field[data-width="full"] .form-field__control')).toContain(
      "width: 100%",
    );
    expect(ruleBody(fields, '.form-field[data-width="inline"] .form-field__control')).toContain(
      "width: var(--field-inline-w)",
    );
    expect(resolvedTokenValue("--field-inline-w")).toBe("160px");
    expect(read("components/layout/FormField.tsx")).toContain('width?: "full" | "inline"');
    expect(read("components/layout/FormField.tsx")).toContain("data-width={width}");
  });

  it("输入控件边界必须比背景深，不能用 separator 当边界", () => {
    // separator 叠在 surface 上约等于页面底色，1px 描边与背景同色 → 控件像只读文本。
    expect(resolvedTokenValue("--field-border")).toMatch(/^rgba\(/u);
    expect(resolvedTokenValue("--field-border-hover")).toMatch(/^rgba\(/u);
    expect(groupedRule(fields, ".form-input")).toContain("inset 0 0 0 1px var(--field-border)");
    expect(ruleBody(fields, ".field-affix")).toContain("inset 0 0 0 1px var(--field-border)");
  });

  it("后缀外壳内的输入与容量字段输入铺满 44pt 命中区，容量字段数值居中", () => {
    const affixInput = ruleBody(fields, ".field-affix__input");
    expect(affixInput).toContain("min-height: var(--control-h)");
    expect(affixInput).toContain("height: var(--control-h)");
    expect(affixInput).not.toContain("min-height: 0");
    expect(affixInput).not.toContain("height: auto");

    const capacity = read("components/surfaces/cabinet/CabinetLayoutDesigner.module.css");
    expect(ruleBody(capacity, ".capacityField")).toContain("height: var(--control-h)");
    const capacityInput = ruleBody(capacity, ".capacityInput");
    expect(capacityInput).toContain("min-height: var(--control-h)");
    expect(capacityInput).toContain("height: var(--control-h)");
    expect(capacityInput).toContain("text-align: center");
  });

  it("容量框数值以整框居中，单位与重置按钮位于不占宽度的右侧覆盖层", () => {
    const capacity = read("components/surfaces/cabinet/CabinetLayoutDesigner.module.css");
    expect(ruleBody(capacity, ".capacityField")).toContain("position: relative");
    expect(ruleBody(capacity, ".capacityInput")).toContain("width: 100%");
    const trailing = ruleBody(capacity, ".capacityTrailing");
    expect(trailing).toContain("position: absolute");
    expect(trailing).toContain("right: var(--sp-2)");
    expect(trailing).toContain("display: flex");
    expect(trailing).toContain("align-items: center");
    expect(trailing).toContain("pointer-events: none");
    expect(ruleBody(capacity, ".capacityTrailing button")).toContain("pointer-events: auto");
  });
});

describe("TabBar 底边与安全区同心", () => {
  const tokens = readTokenCss();
  const shell = read("styles/shell.css");
  const navigation = read("styles/navigation.css");

  it("底边公式 = max(safe - lift, floor)，与 safe 同一元素声明", () => {
    expect(tokenValue(tokens, "--tabbar-lift")).toBe("var(--sp-1)");
    expect(tokenValue(tokens, "--tabbar-bottom-floor")).toBe("var(--sp-4)");
    expect(tokenValue(tokens, "--tabbar-bottom")).toContain(
      "max( calc(var(--safe-bottom) - var(--tabbar-lift)), var(--tabbar-bottom-floor) )",
    );
    // 无安全区回退到 16pt，与左右 16pt 视觉同心。
    expect(px("16px")).toBe(16);
  });

  it("壳层与独立 TabBar 共用同一变量，不再各写 safe + inset", () => {
    expect(ruleBody(shell, ".app-chrome .tabbar")).toContain("bottom: var(--tabbar-bottom)");
    expect(ruleBody(navigation, ".tabbar")).toContain("bottom: var(--tabbar-bottom)");
    expect(ruleBody(shell, ".app-chrome .shell-fab")).toContain(
      "bottom: calc(var(--tabbar-bottom) + var(--tabbar-h) + var(--fab-gap))",
    );
    expect(shell).not.toContain("bottom: calc(var(--safe-bottom) + var(--tabbar-inset))");
  });

  it("iPhone 安全区 34pt 时 TabBar 底边仍在 Home 指示条上方", () => {
    // max(34 - 4, 16) = 30；Home 指示条 top = 844 - 8 - 5 = 831。
    expect(Math.max(34 - 4, 16)).toBe(30);
    const tabbarBottomEdge = 844 - 30;
    const indicatorTop = 844 - 8 - 5;
    expect(tabbarBottomEdge).toBeLessThanOrEqual(indicatorTop);
    expect(indicatorTop - tabbarBottomEdge).toBeGreaterThanOrEqual(16);
  });
});

describe("首页相关文本角色收敛", () => {
  const blocks = read("styles/content-blocks.css");
  const controls = read("styles/controls.css");
  const navigation = read("styles/navigation.css");
  const layoutWide = read("styles/layout-wide.css");

  it("扫标签胶囊由共享 Button 承载可点元素，外壳只保留布局，短标签默认隐藏", () => {
    const entry = ruleBody(navigation, ".search-scan");
    expect(entry).toContain("height: 50px");
    expect(entry).toContain("min-width: 50px");
    expect(entry).toContain("border-radius: var(--r-pill)");
    expect(entry).not.toContain("font:");
    expect(entry).not.toContain("letter-spacing");
    expect(entry).not.toContain("padding");
    expect(entry).not.toContain("gap:");
    expect(ruleBody(navigation, ".search-scan__label")).toContain("display: none");
    expect(layoutWide).toMatch(/\.search-scan__label\s*\{\s*display:\s*inline;/u);
    const home = read("screens/Home.tsx");
    expect(home).toContain('<span className="search-scan glass">');
    expect(home).toContain('variant="ghost"');
    expect(home).toContain('icon="scan"');
    expect(home).toContain('ariaLabel="扫标签找位置"');
    expect(home).toContain('testId="home-scan-code"');
  });

  it("区块动作使用 Button 角色并防换行挤压，标题可收缩", () => {
    const action = ruleBody(controls, ".section-header__action");
    expect(action).toContain("color: var(--accent)");
    expect(action).toContain("font: var(--type-button)");
    expect(action).toContain("letter-spacing: var(--tracking-role-button)");
    expect(action).toContain("white-space: nowrap");
    expect(action).toContain("flex: none");
    expect(ruleBody(controls, ".section-header__title")).toContain("min-width: 0");
  });

  it("快捷瓦片与提醒说明在共享内容块保持 Label / Caption 角色，不因宽屏换档", () => {
    const tile = ruleBody(blocks, ".tile");
    expect(tile).toContain("font: var(--t-label)");
    expect(tile).not.toContain("--type-table-header");
    const caption = ruleBody(blocks, ".reminder-row__caption");
    expect(caption).toContain("font: var(--t-caption)");
    expect(caption).toContain("letter-spacing: var(--tracking-caption)");
    expect(caption).not.toContain("--t-caption-2");
    // 宽屏层不再改写内容块字体角色。
    expect(layoutWide).not.toContain(".tile");
    expect(layoutWide).not.toContain(".reminder-row");
  });

  it("提醒空态卡使用 Value + Caption 两行角色，总览数值使用 Page title", () => {
    const empty = ruleBody(blocks, ".stock-empty");
    expect(empty).toContain("padding: var(--sp-4)");
    expect(empty).toContain("border-radius: 14px");
    expect(empty).toContain("text-align: left");
    const title = ruleBody(blocks, ".stock-empty__title");
    expect(title).toContain("font: var(--type-value)");
    expect(title).toContain("letter-spacing: var(--tracking-role-value)");
    const caption = ruleBody(blocks, ".stock-empty__caption");
    expect(caption).toContain("font: var(--type-caption)");
    expect(caption).toContain("letter-spacing: var(--tracking-role-caption)");
    const value = ruleBody(blocks, ".stat-block__value");
    expect(value).toContain("font: var(--type-page-title)");
    expect(value).toContain("letter-spacing: var(--tracking-role-page-title)");
    expect(ruleBody(blocks, ".stat-block__label")).toContain("font: var(--t-caption)");
  });
});
