/// <reference types="node" />
/**
 * UI 基础层静态契约（token / Sheet 底栏 / 操作区 / 页签 / 卡片）。
 *
 * 覆盖无法在单元环境验证的样式与骨架约束：
 * - 按钮/页签/卡片行数的尺寸 token 是唯一来源，组件样式只消费 token；
 * - 玻璃 Sheet 的 footer 默认透明 + 1px 分隔线，禁止实色暖白条回归；
 * - 操作区只允许一层容器底色（ActionBar / batch 操作条 / 行内动作）；
 * - 三层页签（Segmented / TabBar / Chips）高度各自读 token；
 * - 卡片标题/说明的行数上限来自 token，页面不写 line-clamp。
 *
 * 运行时视觉（截图/计算样式）由最终门禁的浏览器用例验证；本测试只锁结构。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss, tokenValue as resolvedTokenValue } from "./token-source";

const SRC = resolve(import.meta.dirname, "..");

/** 读取 `apps/web/src` 下的文本文件。 */
function read(relativePath: string): string {
  return readFileSync(resolve(SRC, relativePath), "utf8");
}

/** 去掉 CSS 注释，避免命中注释中的说明文字。 */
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

/** 取 token 的声明值并折叠空白。 */
function tokenValue(css: string, name: string): string {
  const match = stripComments(css).match(new RegExp(`${name}:\\s*([^;]+);`, "u"));
  if (!match) throw new Error(`缺少 token ${name}`);
  return match[1].replace(/\s+/gu, " ").trim();
}

describe("控件尺寸 token（tokens.css）", () => {
  const tokens = readTokenCss();

  it("按钮三档尺寸/内边距/命中区/间距是唯一来源", () => {
    expect(resolvedTokenValue("--button-h-sm")).toBe("36px");
    expect(resolvedTokenValue("--button-h-md")).toBe("46px");
    expect(resolvedTokenValue("--button-h-lg")).toBe("53px");
    expect(resolvedTokenValue("--button-pad-sm")).toBe("15px");
    expect(resolvedTokenValue("--button-pad-md")).toBe("20px");
    expect(resolvedTokenValue("--button-pad-lg")).toBe("20px");
    expect(tokenValue(tokens, "--button-h-hit")).toBe("var(--touch-target)");
    expect(resolvedTokenValue("--button-gap")).toBe("6px");
  });

  it("图标钮三档视觉尺寸与表格行内 28px 例外", () => {
    expect(resolvedTokenValue("--icon-button-size-sm")).toBe("28px");
    expect(resolvedTokenValue("--icon-button-size-md")).toBe("34px");
    expect(resolvedTokenValue("--icon-button-size-lg")).toBe("40px");
    expect(resolvedTokenValue("--row-action-h")).toBe("28px");
  });

  it("三层页签与卡片行数 token 齐备", () => {
    expect(resolvedTokenValue("--segment-h")).toBe("38px");
    expect(resolvedTokenValue("--segment-item-h")).toBe("32px");
    expect(resolvedTokenValue("--tab-strip-h")).toBe("50px");
    expect(resolvedTokenValue("--chip-h")).toBe("32px");
    expect(resolvedTokenValue("--card-title-lines")).toBe("2");
    expect(resolvedTokenValue("--card-caption-lines")).toBe("2");
  });
});

describe("按钮组件样式只消费 token", () => {
  const controls = read("styles/controls.css");

  it("LinkButton：透明底 + 44pt 命中区 + accent 默认色", () => {
    const body = ruleBody(controls, ".btn--link");
    expect(body).toContain("background: transparent");
    expect(body).toContain("min-height: var(--button-h-hit)");
    expect(body).toContain("color: var(--accent)");
    expect(ruleBody(controls, '.btn--link[data-tone="neutral"]')).toContain("color: var(--label-2)");
  });

  const iconButtonModule = read("components/ui/IconButton.module.css");
  const tableRowActionModule = read("components/ui/TableRowAction.module.css");

  it("IconButton：视觉尺寸来自 --icon-button-size-*，命中区由 tap-target 扩展", () => {
    const body = ruleBody(iconButtonModule, ".root");
    expect(body).toContain("width: var(--icon-button-size-md)");
    expect(body).toContain("height: var(--icon-button-size-md)");
    expect(ruleBody(iconButtonModule, '.root[data-size="sm"]')).toContain(
      "width: var(--icon-button-size-sm)",
    );
    expect(ruleBody(iconButtonModule, '.root[data-size="lg"]')).toContain(
      "height: var(--icon-button-size-lg)",
    );
  });

  it("TableRowAction：唯一 28px 形态，且没有实色底", () => {
    const body = ruleBody(tableRowActionModule, ".root");
    expect(body).toContain("height: var(--row-action-h)");
    expect(body).toContain("background: transparent");
    expect(ruleBody(tableRowActionModule, '.root[data-tone="danger"]')).toContain(
      "color: var(--danger)",
    );
  });

  it("卡片标题/说明行数只来自 token，页面不写 line-clamp", () => {
    expect(ruleBody(controls, ".card__title")).toContain(
      "-webkit-line-clamp: var(--card-title-lines)",
    );
    expect(ruleBody(controls, ".card__caption")).toContain(
      "-webkit-line-clamp: var(--card-caption-lines)",
    );
  });

  it("行内次要动作不再自带 tint 药丸底", () => {
    expect(ruleBody(controls, ".member-row__action")).toContain("background: transparent");
  });
});

describe("Sheet 底栏默认透明（玻璃内禁止实色块）", () => {
  const primitives = read("styles/layout-primitives.css");

  it(".sheet__foot 默认透明 + 1px 分隔线，不再铺 --surface", () => {
    const body = ruleBody(primitives, ".sheet__foot");
    expect(body).toContain("background: transparent");
    expect(body).toContain("border-top: 1px solid var(--separator)");
    expect(body).not.toContain("background: var(--surface)");
  });

  it("flush 语义保留：只收紧顶部留白，不改变透明度", () => {
    const body = ruleBody(primitives, ".sheet__foot--flush");
    expect(body).toContain("padding-top: 10px");
    expect(body).not.toContain("background");
  });

  it("任何样式都不得把 sheet__foot 改回实色", () => {
    for (const file of [
      "styles/layout-primitives.css",
      "styles/overlays.css",
      "styles/desktop.css",
      "admin/styles/shell.css",
    ]) {
      const css = stripComments(read(file));
      expect(css, `${file} 不得为 sheet__foot 铺实色`).not.toMatch(
        /\.sheet__foot[^{]*\{[^}]*background:\s*var\(--surface\)/u,
      );
    }
  });

  it("扫码结果 Sheet 依赖共享 footer，不自造底栏类", () => {
    const scan = read("screens/Scan.tsx");
    expect(scan).toContain("<Sheet");
    expect(scan).not.toContain("footerClassName");
    expect(scan).not.toContain("sheet__foot");
  });
});

describe("操作区只允许一层容器底色", () => {
  it("ActionBar 的次操作由 LinkButton 承载，样式只负责居中", () => {
    const primitives = read("styles/layout-primitives.css");
    expect(primitives).toContain(".action-bar > .btn--link");
    expect(primitives).not.toContain(".action-bar__secondary");
    expect(ruleBody(primitives, ".action-bar")).not.toContain("background:");
  });

  it("batch 操作条内部动作透明，只有容器一层底色", () => {
    const batch = read("components/screens/BatchSelection.module.css");
    const bar = ruleBody(batch, ":global(.batch-action-bar)");
    expect(bar).toContain("background: var(--surface)");
    expect(ruleBody(batch, ".barButton"), "动作按钮不应再带 tint 底").toContain(
      "background: transparent",
    );
    for (const selector of [".barButtonPrimary", ".barButtonDanger"]) {
      expect(ruleBody(batch, selector), `${selector} 只允许文字色分层`).not.toContain(
        "background",
      );
    }
    // 断言范围限定在操作条自身：结果卡的行图标/关闭钮属于结果面板层级，
    // 不是「条 → 按钮 → 图标」的重复底色；它们的底色由卡片样式单独约束。
    expect(batch, "操作条不得再铺第二层 tint 底").not.toMatch(
      /:global\(\.batch-action-bar\)[^{}]*\{[^}]*background:\s*var\(--(?:surface-2|accent-soft)\)/u,
    );
    expect(ruleBody(batch, ".barCancel")).not.toContain("background");
  });
});

describe("三层页签高度读 token", () => {
  it("Segmented / TabBar / Chips 各自消费唯一 token", () => {
    expect(ruleBody(read("styles/overlays.css"), ".segmented")).toContain("height: var(--segment-h)");
    expect(ruleBody(read("styles/overlays.css"), ".segmented__item")).toContain(
      "height: var(--segment-item-h)",
    );
    expect(ruleBody(read("styles/navigation.css"), ".tab")).toContain(
      "height: var(--tab-strip-h)",
    );
    expect(ruleBody(read("styles/controls.css"), ".chip")).toContain("height: var(--chip-h)");
  });
});
