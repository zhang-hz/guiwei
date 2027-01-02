/// <reference types="node" />
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * CSS 架构收敛的静态契约：首页无页面专属样式、家庭页页面样式只剩布局。
 *
 * 这里锁定「首页无页面 CSS、一页一文件、页面只布局、宽屏统一进 L2、
 * 共享内容网格承担列数」的结构不再退化；运行时几何由隔离 WebKit 布局审计验证。
 */
const SRC = resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return readFileSync(resolve(SRC, relativePath), "utf8");
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
}

const VISUAL_DECLARATION =
  /(?:^|\n)\s*(?:font(?:-.+)?|color|background(?:-.+)?|backdrop-filter|box-shadow|border(?:-.+)?|border-radius|opacity|filter|text-shadow|letter-spacing|line-height)\s*:/u;

describe("首页无页面样式 / 家庭页页面样式只剩布局", () => {
  it("首页页面样式、重复的 feature 页面样式与 per-page wide 已删除", () => {
    for (const file of [
      "styles/home.css",
      "features/home/home.css",
      "features/family/family.css",
      "styles/wide-home.css",
      "styles/wide-family.css",
    ]) {
      expect(existsSync(resolve(SRC, file)), `${file} 不应重新出现`).toBe(false);
    }
  });

  it("family.css 不再声明视觉属性", () => {
    const file = "styles/family.css";
    const css = stripComments(read(file));
    const violations = css
      .split("\n")
      .filter((line) => VISUAL_DECLARATION.test(line))
      .map((line) => line.trim());
    expect(violations, `${file} 出现视觉声明`).toEqual([]);
  });

  it("首页布局由共享组件与共享网格承担，页面不写 CSS、类名钩子或断点", () => {
    expect(read("styles/screens.css")).not.toContain('"./home.css"');
    const home = read("screens/Home.tsx");
    expect(home).not.toContain('className="home');
    expect(home).not.toContain("data-hscroll");
    expect(home).not.toContain("data-to=");
    expect(home).not.toContain("data-href");

    const navigation = read("styles/navigation.css");
    expect(navigation).toContain(".search-scan {");
    expect(read("styles/controls.css")).not.toContain(".icon-circle--pill");

    const primitives = stripComments(read("styles/layout-primitives.css"));
    expect(primitives).toMatch(
      /\.section-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(/u,
    );
    expect(primitives).toMatch(/\.section-grid\s*\{[^}]*gap:\s*var\(--section-gap\);/u);

    const blocks = stripComments(read("styles/content-blocks.css"));
    expect(blocks).toMatch(
      /\.room-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(/u,
    );
    expect(blocks).not.toContain(".entry-card");

    const wide = stripComments(read("styles/layout-wide.css"));
    for (const selector of [
      ".dashboard-",
      ".dash-block",
      ".recent-scroll",
      ".tile-grid",
      ".room-grid",
      ".entry-card",
      ".tile {",
      ".tile__icon",
      ".reminder-row",
      ".media-card",
      ".room-card",
    ]) {
      expect(wide, `layout-wide.css 不应保留首页/内容块宽屏规则 ${selector}`).not.toContain(
        selector,
      );
    }
    expect(wide).toContain(".search-scan__label");
    expect(wide).toContain(".screen--tab .card");
    expect(wide).not.toContain(".stock-card");
    expect(wide).not.toContain(":has(");
  });

  it("宽屏规则统一进 layout-wide：设备档由媒体查询表达、宽度由容器查询收口", () => {
    // 注释里允许说明「不再用 .family 页面选择器」；这里只看实际选择器/声明。
    const wide = stripComments(read("styles/layout-wide.css"));
    expect(wide).toContain("(min-width: 700px) and (pointer: coarse) and (orientation: landscape)");
    expect(wide).toContain("@container app (min-width: 700px)");
    expect(wide).toContain(".search-scan__label");
    expect(wide).toContain(".screen--tab .card");
    expect(wide).not.toContain("data-wide");
    expect(wide).not.toContain(".home");
    expect(wide).not.toContain(".family");
    expect(wide).not.toContain("wide-home.css");
    expect(wide).not.toContain("wide-family.css");
  });

  it("L2 宽度层不出现页面/路由选择器（页面差异回组件 @container 或 L3 布局）", () => {
    const pageClasses = new Set([
      "home",
      "family",
      "find",
      "spaces",
      "rooms",
      "inbox",
      "trash",
      "notifications",
      "scan",
      "onboarding",
      "join",
      "install",
      "add",
      "import",
      "inventory",
      "manage",
    ]);
    const isPageClass = (name: string) =>
      name !== "home-indicator" &&
      (pageClasses.has(name) || [...pageClasses].some((page) => name.startsWith(`${page}-`)));
    for (const file of [
      "styles/layout-wide.css",
      "styles/responsive.css",
      "styles/tablet-navigation.css",
      "styles/wide-shell.css",
      "styles/wide-sidebar.css",
      "styles/wide-device-preview.css",
    ]) {
      const css = stripComments(read(file));
      const selectors = [...css.matchAll(/(?:^|\})\s*([^@{}][^{}]*?)\{/gu)]
        .map((match) => match[1].split(",")[0]?.trim() ?? "")
        .filter(Boolean);
      const pageNamed = selectors.filter((selector) => {
        const classes = [...selector.matchAll(/\.([a-z][\w-]*)/gu)].map((match) => match[1]);
        return classes.some(isPageClass);
      });
      expect(pageNamed, `${file} 出现 L2 页面选择器`).toEqual([]);
    }
  });
});

describe("可复用内容块进入 L1", () => {
  it("MediaCard / RoomCard / ActionTile / StatBlock / ReminderRow 有唯一视觉实现", () => {
    const blocks = read("styles/content-blocks.css");
    for (const selector of [
      ".media-card {",
      ".room-card {",
      ".tile {",
      ".stat-block {",
      ".reminder-row {",
    ]) {
      expect(blocks).toContain(selector);
    }
    // 首页模型库入口由共享 RowButton/ListRow 承担；单页 EntryCard 与其视觉已删除。
    expect(blocks).not.toContain(".entry-card");
    expect(existsSync(resolve(SRC, "features/home/components/EntryCard.tsx"))).toBe(false);
    expect(read("components/layout/index.ts")).not.toContain('from "./EntryCard"');
    expect(read("components/layout/index.ts")).toContain('from "./MediaCard"');
    expect(read("components/layout/index.ts")).toContain('from "./ReminderRow"');
    expect(read("components/layout/index.ts")).toContain('from "./RoomCard"');
    expect(read("components/layout/index.ts")).toContain('from "./StatBlock"');
  });

  it("家庭空间统计并入身份卡摘要，不再各自实现 family-stat", () => {
    // 家庭页第二块不再是裸统计卡：房间/柜子/物品只在身份卡内以「空间」摘要行出现。
    const family = read("screens/Family.tsx");
    expect(family).toContain("<FamilyIdentityCard");
    expect(family).not.toContain("<StatBlock");
    expect(family).not.toContain("family-stat__");
    expect(family).not.toContain('className="family-stats"');
    const identity = read("features/family/components/FamilyIdentityCard.tsx");
    expect(identity).toContain('className="card family-identity"');
    // 空间摘要行由共享 RowButton 承载：稳定选择器仍是 family-spaces-summary。
    expect(identity).toContain('family-spaces-summary');
  });

  it("跨页反馈块使用语义命名，页面专属死选择器不留在 L1", () => {
    const feedback = read("styles/feedback.css");
    expect(feedback).toContain(".inline-feedback {");
    expect(feedback).not.toContain("family-feedback");
    expect(feedback).not.toContain("family-hint");
    expect(read("styles/page-head.css")).not.toContain(".spaces-summary");
  });
});
