/// <reference types="node" />
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * CSS 架构收敛的静态契约：Home / Family 样板。
 *
 * 运行时视觉由 docs/progress/shots/css-convergence 的隔离 WebKit 前后截图验证；
 * 这里锁定「一页一文件、页面只布局、宽屏统一进 L2」的结构不再退化。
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

describe("Home / Family 页面样式只剩布局", () => {
  it("一页一文件：重复的 feature 页面样式与 per-page wide 已删除", () => {
    for (const file of [
      "features/home/home.css",
      "features/family/family.css",
      "styles/wide-home.css",
      "styles/wide-family.css",
    ]) {
      expect(existsSync(resolve(SRC, file)), `${file} 不应重新出现`).toBe(false);
    }
  });

  it("home.css / family.css 不再声明视觉属性", () => {
    for (const file of ["styles/home.css", "styles/family.css"]) {
      const css = stripComments(read(file));
      const violations = css
        .split("\n")
        .filter((line) => VISUAL_DECLARATION.test(line))
        .map((line) => line.trim());
      expect(violations, `${file} 出现视觉声明`).toEqual([]);
    }
  });

  it("首页搜索行只保留布局：扫码入口视觉在 L1，快捷与提醒共用瓦片网格", () => {
    const home = stripComments(read("styles/home.css"));
    expect(home).not.toContain("home-search__scan");
    expect(home).not.toContain("@media");
    expect(home).toContain(".tile-grid {");
    expect(home).toMatch(/\.tile-grid\s*\{[^}]*gap:\s*var\(--card-gap\);/u);
    const navigation = read("styles/navigation.css");
    expect(navigation).toContain(".search-scan {");
    expect(read("styles/controls.css")).not.toContain(".icon-circle--pill");
    const wide = stripComments(read("styles/layout-wide.css"));
    expect(wide).toContain(".tile-grid {");
    expect(wide).toMatch(/\.tile-grid\s*\{[^}]*grid-template-columns:\s*repeat\(/u);
    expect(wide).not.toContain(".stock-card");
    expect(wide).not.toContain(":has(");
  });

  it("宽屏规则统一进 layout-wide：设备档由媒体查询表达、宽度由容器查询收口", () => {
    // 注释里允许说明「不再用 .family 页面选择器」；这里只看实际选择器/声明。
    const wide = stripComments(read("styles/layout-wide.css"));
    expect(wide).toContain("(min-width: 700px) and (pointer: coarse) and (orientation: landscape)");
    expect(wide).toContain("@container app (min-width: 700px)");
    expect(wide).toContain(".dashboard-tools");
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
  it("EntryCard / MediaCard / ActionTile / StatBlock / ReminderRow 有唯一视觉实现", () => {
    const blocks = read("styles/content-blocks.css");
    for (const selector of [
      ".entry-card {",
      ".media-card {",
      ".tile {",
      ".stat-block {",
      ".reminder-row {",
    ]) {
      expect(blocks).toContain(selector);
    }
    // EntryCard 由布局出口下沉到首页特性（找物页空态改造后仅剩单消费）；视觉仍必须
    // 只有 content-blocks.css 一份，不得在特性目录重写第二套视觉。
    expect(read("components/layout/index.ts")).not.toContain('from "./EntryCard"');
    expect(existsSync(resolve(SRC, "features/home/components/EntryCard.tsx"))).toBe(true);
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
