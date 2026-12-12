/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss, tokenValue, tokenValueIn } from "./token-source";

/**
 * HIG 间距 / 字体 / 对比度 / 浮动 chrome 的静态契约。
 *
 * 运行时几何由 `apps/web/scripts/ui-float-spacing-audit.mjs` 在真实 WebKit 中断言；
 * 这里锁定 token 与选择器本身，防止后续页面又写回 10/14/18/28 的局部魔数，
 * 或把浮动 chrome 改回实色条。
 */
function read(relativePath: string): string {
  return readFileSync(resolve(import.meta.dirname, "..", relativePath), "utf8");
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

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(value: string): Rgba | null {
  const hex = value.match(/^#([0-9a-f]{6})$/iu);
  if (hex) {
    const raw = hex[1];
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgba = value.match(/rgba?\(([^)]+)\)/u);
  if (!rgba) return null;
  const [r = "0", g = "0", b = "0", a = "1"] = rgba[1]
    .split(",")
    .map((part) => part.trim());
  return { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
}

/** 半透明文字叠在实色背景上的合成色。 */
function composite(fg: Rgba, bg: Rgba): Rgba {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function channel(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(color: Rgba): number {
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

function contrastRatio(a: Rgba, b: Rgba): number {
  const light = Math.max(luminance(a), luminance(b));
  const dark = Math.min(luminance(a), luminance(b));
  return (light + 0.05) / (dark + 0.05);
}

/** 取某个选择器块里的 token 颜色（用于逐方向核对对比度）。 */
function colorToken(selector: string, token: string): Rgba {
  const value = tokenValueIn(selector, token).trim();
  const color = parseColor(value);
  if (!color) throw new Error(`${selector} 的 ${token} 不是可解析颜色：${value}`);
  return color;
}

describe("HIG 间距 token", () => {

  it("同组卡片 12 / 组间 24 / 列表 group 0 / 屏幕底部 16 都有唯一来源，另有 compact 档", () => {
    expect(tokenValue("--card-gap")).toBe("12px");
    expect(tokenValue("--section-gap")).toBe("24px");
    expect(tokenValue("--card-gap-compact")).toBe("8px");
    expect(tokenValue("--section-gap-compact")).toBe("16px");
    expect(tokenValue("--list-gap")).toBe("0px");
    expect(tokenValue("--screen-bottom-gap")).toBe("16px");
  });

  it("页面与区块使用 token，而不是局部魔数", () => {
    const home = read("styles/home.css");
    expect(ruleBody(home, ".home-tools")).toContain("gap: var(--card-gap)");
    expect(ruleBody(home, ".home-dash")).toContain("gap: var(--section-gap)");
    expect(ruleBody(home, ".dash-block")).toContain("gap: var(--card-gap)");
    expect(ruleBody(home, ".home-inbox")).toContain(
      "margin-top: var(--section-gap)",
    );
    expect(ruleBody(home, ".room-grid")).toContain("gap: var(--card-gap)");

    const family = read("styles/family.css");
    expect(ruleBody(family, ".family-layout")).toContain("gap: var(--section-gap)");
    // 家庭页区块由 L1 共享卡区块承载：组内节奏只在共享原语里声明一次。
    const blocks = read("styles/layout-primitives.css");
    expect(ruleBody(blocks, ".card-section")).toContain("gap: var(--card-gap)");

    const controls = read("styles/controls.css");
    expect(ruleBody(controls, ".section-header")).toContain(
      "margin: var(--section-gap) 2px var(--card-gap)",
    );
    expect(ruleBody(controls, ".list-group")).toContain("gap: var(--list-gap)");
  });

  it("列表 group 显式 0，不会靠行 margin 拼出不一致间距", () => {
    const controls = stripComments(read("styles/controls.css"));
    expect(controls).toContain("--list-gap");
    expect(ruleBody(controls, ".list-row")).not.toMatch(/margin-(top|bottom):\s*\d+px/u);
  });
});

describe("三级文字对比度（WCAG AA 可读下限）", () => {

  it.each([
    [":root", "porcelain"],
    [':root[data-mood="studio"]', "studio"],
    [':root[data-mood="dusk"]', "dusk"],
  ])("%s 的 --label-3 在 --surface 上 ≥ 3:1", (selector, label) => {
    const foreground = colorToken(selector, "--label-3");
    const background = colorToken(selector, "--surface");
    const ratio = contrastRatio(composite(foreground, background), background);
    expect(ratio, `${label} label-3 对比度 ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
  });
});

describe("语义字体与按压反馈", () => {
  const tokens = readTokenCss();
  const pageHead = read("styles/page-head.css");
  const blocks = read("styles/content-blocks.css");
  const navigation = read("styles/navigation.css");

  it("语义字号族齐备，页面按族引用", () => {
    const pxTokens: Array<[string, string]> = [
      ["--text-display", "28px"],
      ["--leading-display", "34px"],
      ["--text-title-3", "18px"],
      ["--leading-title-3", "24px"],
      ["--text-headline", "17px"],
      ["--leading-headline", "22px"],
      ["--text-body", "16px"],
      ["--leading-body", "23px"],
      ["--text-subhead", "14px"],
      ["--leading-subhead", "19px"],
      ["--text-footnote", "12px"],
      ["--leading-footnote", "16px"],
      ["--text-caption", "12px"],
      ["--leading-caption", "16px"],
      ["--text-badge", "12px"],
      ["--leading-badge", "14px"],
      ["--text-tab", "12px"],
      ["--leading-tab", "14px"],
    ];
    for (const [name, value] of pxTokens) expect(tokenValue(name), name).toBe(value);
    expect(tokens).toContain("--t-large-title: var(--t-display)");
    expect(ruleBody(pageHead, ".page-head__title")).toContain("font: var(--type-page-title)");
    expect(ruleBody(pageHead, ".page-head__caption")).toContain("font: var(--type-caption)");
    expect(ruleBody(read("styles/controls.css"), ".list-row__title")).toContain(
      "font: var(--t-body)",
    );
  });

  it("可点卡片/标签都有按压反馈，不使用位移动画以外的属性", () => {
    expect(ruleBody(read("styles/controls.css"), ".btn:active")).toContain("scale(0.965)");
    expect(ruleBody(blocks, ".entry-card:active")).toContain("scale(0.99)");
    expect(ruleBody(blocks, ".room-card:active")).toContain("scale(0.985)");
    expect(ruleBody(blocks, ".tile:active")).toContain("scale(0.97)");
    expect(ruleBody(read("styles/glass.css"), ".glass-interactive:active")).toContain(
      "scale(0.975)",
    );
    // Tab 只切换选中态，不再叠 :active 缩放/过冲动画（弹跳来源）。
    expect(navigation).not.toContain("tab-pop");
    expect(navigation).not.toContain(".tab:active");
  });

  it("可点行/链接的按压反馈是 90ms 背景变化，不做缩放", () => {
    const controls = read("styles/controls.css");
    const row = ruleBody(controls, ".list-row--tap:active");
    expect(row).toContain("color-mix");
    expect(row).not.toContain("transform");
    // UA tap highlight 在 base 层对 <a>/role=button 一同重置（家庭页设置行是 Link）。
    const base = stripComments(read("styles/base.css"));
    const selector = base.indexOf("[role=\"button\"]");
    expect(selector).toBeGreaterThan(-1);
    expect(base.slice(selector, selector + 260)).toContain(
      "-webkit-tap-highlight-color: transparent",
    );
  });

  it("触控目标 ≥ 44pt 且语义 token 没有被页面覆盖", () => {
    expect(tokenValue("--touch-target")).toBe("44px");
    expect(tokenValue("--nav-h")).toBe("44px");
    expect(tokenValue("--nav-row-pad-y")).toBe("4px");
    expect(tokenValue("--nav-row-h")).toBe("calc(44px + 2 * 4px)");
    expect(tokenValue("--row-h")).toBe("52px");
    expect(ruleBody(read("styles/layout-invariants.css"), ":where(.icon-circle, .nav-circle)")).toContain(
      "min-width: var(--touch-target)",
    );
    // 导航行高度只有一条全局契约：44pt 内容槽 + 上下固定避让，不存在页面级第二档。
    const nav = ruleBody(read("styles/shell.css"), ".screen[data-scaffold] .screen__nav");
    expect(nav).toContain("height: var(--nav-row-h)");
    expect(nav).toContain("min-height: var(--nav-row-h)");
    expect(read("styles/shell.css")).not.toContain("--nav-row-h-roomy");
    expect(read("styles/shell.css")).not.toContain('data-nav-size="roomy"');
  });
});

describe("浮动 chrome 的透明外围", () => {
  const shell = read("styles/shell.css");

  it("外层 chrome 容器只有几何：透明、无渐变、无模糊、无投影", () => {
    const chrome = ruleBody(shell, ".app-chrome");
    expect(chrome).toContain("background: transparent");
    expect(chrome).toContain("background-image: none");
    expect(chrome).toContain("border: 0");
    expect(chrome).toContain("box-shadow: none");
    expect(chrome).toContain("backdrop-filter: none");
  });

  it("浮动 chrome 不再占网格行；底部安全区在所有页面都是内容内边距而非布局行", () => {
    expect(ruleBody(shell, '.app[data-chrome="float"]')).toContain(
      "grid-template-rows: auto minmax(0, 1fr)",
    );
    expect(ruleBody(shell, '.app[data-chrome="float"] .app-chrome')).toContain(
      "position: absolute",
    );
    // 单一安全区口径：chrome 状态不得改 --screen-safe-bottom，也不得让滚动脚手架出现底部保留行。
    expect(shell).not.toContain("--screen-safe-bottom: 0px");
    expect(ruleBody(shell, ".app .screen[data-scaffold]")).toContain(
      "grid-template-rows: var(--screen-safe-top) auto auto minmax(0, 1fr)",
    );
    expect(ruleBody(shell, ".app .screen[data-scaffold]")).not.toContain(
      "var(--screen-safe-bottom)",
    );
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__safe-bottom")).toContain("display: none");
    expect(
      ruleBody(shell, ".screen[data-scaffold].screen--immersive .screen__safe-bottom"),
    ).toContain("display: block");
  });

  it("滚动视口底部让位 = 安全区 + 16；浮动 chrome 追加 chrome 本体", () => {
    expect(ruleBody(shell, '.app[data-chrome="float"] .screen[data-scaffold] .screen__body')).toContain(
      "calc(var(--chrome-h) + var(--safe-bottom) + var(--screen-bottom-gap))",
    );
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__body")).toContain(
      "padding-bottom: calc(var(--screen-safe-bottom) + var(--screen-bottom-gap))",
    );
    // 浮动坞同样从视口真实底边反推：坞高 + 坞间距 + 安全区 + 呼吸。
    expect(ruleBody(shell, '.screen[data-scaffold][data-dock="1"] .screen__body')).toContain(
      "var(--screen-safe-bottom)",
    );
    // 任务胶囊的安全区页公式必须包含安全区（内容视口铺到视口底边后不再自动扣减）。
    expect(ruleBody(shell, '.app[data-task-pill="1"] .screen[data-scaffold] .screen__body')).toContain(
      "var(--screen-safe-bottom)",
    );
  });
});
