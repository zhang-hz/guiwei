/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { tokenValue as resolvedTokenValue } from "./token-source";

/**
 * 44pt 命中区 / 文本截断 / 页面标题的静态契约。
 *
 * 运行时几何由 `apps/web/scripts/ui-hit-truncation-shots.mjs` 在隔离 WebKit 中复测；
 * 这里锁定唯一来源与页面用法，避免页面重新手写 padding / overflow / ellipsis：
 * - 命中区扩展只在 L1 layout-invariants（及管理台 L1）：共享类统一覆盖，业务控件用 .tap-target；
 * - 输入型控件用 .tap-input / .slider 补可点高度；
 * - 截断工具类成对声明，代表页 CSS 不再自写 text-overflow / line-clamp；
 * - 推入页导航标题按 nav 角色（headline 17），页面标题按 title-1（24）；页面不再有私有字号。
 */

const SRC = resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return readFileSync(join(SRC, relativePath), "utf8");
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
}

/** 取以 selector 开始（可处于逗号分组）的规则声明块；避免 .foo 误匹配 .foo-bar。 */
function ruleBody(css: string, selector: string): string {
  const source = stripComments(css);
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(`(?:^|\\n)\\s*${escaped}(?:\\s*,|\\s*\\{)`, "u");
  const match = pattern.exec(source);
  if (!match) return "";
  const brace = source.indexOf("{", match.index);
  const end = source.indexOf("}", brace);
  if (brace === -1 || end === -1) return "";
  return source.slice(match.index, end).replace(/\s+/gu, " ");
}

function cssFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) return cssFiles(full);
    return full.endsWith(".css") ? [full] : [];
  });
}

describe("44pt 命中区：L1 唯一入口", () => {
  const invariants = read("styles/layout-invariants.css");

  it("提供 .tap-target / .tap-target--before / .tap-input 通用能力", () => {
    expect(invariants).toContain(".tap-target,");
    expect(invariants).toContain(".tap-target--before::before");
    expect(invariants).toContain(".tap-input");
    const after = ruleBody(invariants, ".tap-target::after");
    expect(after).toContain("min-width: var(--touch-target)");
    expect(after).toContain("min-height: var(--touch-target)");
    expect(after).toContain("position: absolute");
  });

  it("共享控件类全部由 L1 统一覆盖（按钮/chip/tab/开关/侧栏/列表行动作）", () => {
    const shared = [
      ".chip",
      ".btn--sm",
      ".segmented__item",
      ".switch",
      ".notify-tab",
      ".notify-kind-tab",
      ".notify-action",
      ".trash-select-mode",
      ".item-lists-action",
      ".inventory-btn",
      ".find-mode__btn",
      ".scan-icon-btn",
      ".scan-control",
      ".scan-privacy__close",
      ".section-header__action",
      ".member-row__action",
      ".room-order-btn",
      ".app-sidebar__search",
      ".app-sidebar__foot-link",
    ];
    for (const selector of shared) {
      expect(invariants, `缺少共享命中区 ${selector}`).toContain(selector);
    }
  });

  it("分类 chip 的 44pt 命中区不被横向滚动轨道裁切（32 视觉 + 上下 6）", () => {
    expect(ruleBody(read("styles/controls.css"), ".chip")).toContain("height: var(--chip-h)");
    expect(ruleBody(read("styles/layout-primitives.css"), ".chips-scroller__track")).toContain(
      "padding: 6px 0",
    );
  });

  it("共享吸顶大纲的分项命中区与大纲行同为 44pt（不再 36 视觉盒）", () => {
    const tab = ruleBody(read("components/layout/FormOutline.module.css"), ".tab");
    expect(tab).toContain("min-height: var(--touch-target)");
    expect(tab).not.toContain("calc(var(--form-outline-h)");
  });

  it("共享吸顶大纲有可辨识外边界、轻阴影和 sticky 顶部间距，且不压缩 44pt 内高", () => {
    const outline = read("components/layout/FormOutline.module.css");
    const root = ruleBody(outline, ".root");
    expect(root).toContain("top: var(--sp-1)");
    expect(root).toContain("border: 1px solid var(--separator-strong)");
    expect(root).toContain("box-shadow: var(--shadow-md)");
    // 外边框占 2px：总高 +2，内部仍保留 44pt，不破坏分项命中区。
    expect(root).toContain("height: calc(var(--form-outline-h) + 2px)");
    expect(ruleBody(outline, ".tab")).toContain("min-height: var(--touch-target)");
  });

  it("管理台侧栏项/面包屑/退出按钮沿用同一 44pt 约束", () => {
    const admin = read("admin/styles/base.css");
    for (const selector of [".adm-nav__item", ".adm-account__exit", ".adm-breadcrumb__link"]) {
      expect(admin, `管理台命中区缺少 ${selector}`).toContain(selector);
    }
    expect(admin).toContain("min-width: var(--touch-target)");
    expect(admin).toContain("min-height: var(--touch-target)");
  });

  it("输入型控件有可点高度：滑杆与行内标题输入", () => {
    expect(ruleBody(read("styles/overlays.css"), ".slider")).toContain(
      "min-height: var(--touch-target)",
    );
    expect(read("screens/Scan.tsx")).toContain('className="form-input tap-input"');
    expect(ruleBody(read("features/item/add-page.css"), ".draft-card__name")).not.toContain("height:");
  });

  it("页面/feature CSS 不再自写伪元素命中区（L1 之外 0 处）", () => {
    const pseudoHit = /::(?:before|after)\s*\{[^}]*var\(--touch-target\)/u;
    const violations = cssFiles(SRC)
      .filter((file) => !file.includes(`${join("styles", "layout-invariants.css")}`))
      .filter((file) => !file.includes(join("admin", "styles", "base.css")))
      .map((file) => ({ file: relative(SRC, file), css: stripComments(readFileSync(file, "utf8")) }))
      .filter(({ css }) => pseudoHit.test(css))
      .map(({ file }) => file);
    expect(violations).toEqual([]);
  });
});

describe("文本截断：通用 clamp 工具与页面策略", () => {
  const invariants = read("styles/layout-invariants.css");

  it("single-line / multi-line / wrap 三类能力齐备", () => {
    const single = ruleBody(invariants, ".u-clamp-1");
    expect(single).toContain("overflow: hidden");
    expect(single).toContain("text-overflow: ellipsis");
    expect(single).toContain("white-space: nowrap");

    const double = ruleBody(invariants, ".u-clamp-2");
    expect(double).toContain("-webkit-line-clamp: 2");
    expect(double).toContain("-webkit-box-orient: vertical");

    expect(ruleBody(invariants, ".u-clamp-3")).toContain("-webkit-line-clamp: 3");

    const wrap = ruleBody(invariants, ".u-wrap");
    expect(wrap).toContain("overflow: visible");
    expect(wrap).toContain("text-overflow: clip");
    expect(wrap).toContain("white-space: normal");
  });

  it("代表页 CSS 不再自写 text-overflow / line-clamp", () => {
    const pages = [
      "styles/family.css",
      "features/notify/notify.css",
      "features/rooms/rooms.css",
      "features/cabinet/definition.css",
      "features/cabinets/spaces-page.css",
      "admin/styles/views/overview.css",
    ];
    for (const file of pages) {
      const css = stripComments(read(file));
      expect(css, `${file} 仍自写 text-overflow`).not.toContain("text-overflow");
      expect(css, `${file} 仍自写 line-clamp`).not.toContain("line-clamp");
    }
  });

  it("全量 L3/L4 不再新增自写截断（棘轮基线只降不升）", () => {
    const baseline = JSON.parse(
      readFileSync(join(SRC, "styles", "truncation.baseline.json"), "utf8"),
    ) as { total: number; files: Record<string, number> };
    const LAYOUT_ONLY = new Set([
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
      if (LAYOUT_ONLY.has(rel) || rel.startsWith("components/")) continue;
      const count = (stripComments(readFileSync(file, "utf8")).match(/text-overflow|line-clamp/gu) ?? [])
        .length;
      if (count > 0) current.set(rel, count);
    }
    const regressions = [...current.entries()]
      .filter(([file, count]) => count > (baseline.files[file] ?? 0))
      .map(([file, count]) => `${file} ${baseline.files[file] ?? 0} → ${count}`);
    expect(regressions, "新增自写截断").toEqual([]);
    const total = [...current.values()].reduce((sum, count) => sum + count, 0);
    expect(total, "自写截断总量只能下降").toBeLessThanOrEqual(baseline.total);
  });

  it("KPI / 通知 / 列表行截断都带完整文本（title 或 aria-label）", () => {
    expect(read("admin/views/overview/OverviewView.tsx")).toContain(
      "className={`${styles.kpiHint} u-clamp-2`} title={kpi.hint}",
    );
    expect(read("screens/Notifications.tsx")).toContain("title={notification.title}");
    expect(read("screens/Notifications.tsx")).toContain("title={notification.body ?? \"查看详情\"}");
    expect(read("screens/Inbox.tsx")).toContain('className="list-row__title" title={item.name}');
    expect(read("features/trash/components/TrashItemRow.tsx")).toContain(
      'className="list-row__title" title={item.name}',
    );
    expect(read("features/family/components/FamilyIdentityCard.tsx")).toContain(
      'className="family-identity__name t-title-2 u-clamp-1"',
    );
    expect(read("features/family/components/FamilyIdentityCard.tsx")).toContain(
      "title={family.name}",
    );
  });

  it("家庭页长说明通过 .u-wrap 换行，而不是页面选择器覆盖 overflow", () => {
    const family = read("styles/family.css");
    expect(family).not.toContain(".family .list-row__caption");
    expect(read("features/family/components/MembersInvitationsSection.tsx")).toContain(
      'className="list-row__caption u-wrap"',
    );
  });
});

describe("页面标题：语义层级与移动端下限", () => {
  const shell = read("styles/shell.css");

  it("页面标题 ≥20 且推入页导航标题按 nav 角色渲染", () => {
    // 七档角色里页面标题取 title-1（24）；推入页导航标题按 nav 角色（headline 17），
    // 不再复用 title-2。这里锁定「移动端页面标题下限」与导航标题的角色来源。
    const pageTitle = Number.parseFloat(resolvedTokenValue("--text-title-1"));
    expect(pageTitle).toBeGreaterThanOrEqual(20);
    expect(Number.parseFloat(resolvedTokenValue("--text-title-3"))).toBe(18);
    const navTitle = ruleBody(shell, ".screen__nav-title");
    expect(navTitle).toContain("font: var(--type-nav-title)");
    expect(navTitle).toContain("letter-spacing: var(--tracking-role-nav-title)");
  });

  it("PageHeader / 管理台页标题使用页面级层级，不再有页面私有字号", () => {
    expect(ruleBody(read("styles/page-head.css"), ".page-head__title")).toContain(
      "font: var(--type-page-title)",
    );
    expect(ruleBody(read("admin/styles/shell.css"), ".adm-header__title")).toContain(
      "font: var(--type-page-title)",
    );
    const overrides = cssFiles(SRC)
      .filter((file) => !file.endsWith(join("styles", "shell.css")))
      .filter((file) => stripComments(readFileSync(file, "utf8")).includes(".screen__nav-title"))
      .map((file) => relative(SRC, file));
    expect(overrides, "页面不得覆盖导航标题字号").toEqual([]);
  });
});

describe("通用类使用点（不是单页 DIY）", () => {
  it(".tap-target 至少覆盖 6 个共享/代表页面消费文件", () => {
    // 注意：AddItemForm 的数量控件已改用共享 NumberStepper（44pt 列宽按钮），
    // 外层再套 .tap-target 会让伪元素覆盖子按钮、拦截点击（回归 3669e2c），
    // 因此它不应出现在 tap-target 消费清单里。
    // Notifications 的筛选/动作已迁到共享 Segmented/Button/LinkButton 与 chip 类（命中区随组件），
    // 页面不再手写 .tap-target，由下方独立断言守护。
    const files = [
      "components/screens/SpacesActions.tsx",
      "screens/Inbox.tsx",
      "screens/Trash.tsx",
      "screens/NewCabinet.tsx",
      "features/rooms/components/RoomEditorSheet.tsx",
      "features/item/components/AddItemLots.tsx",
      "features/cabinet/CabinetLayoutDesigner.tsx",
    ];
    for (const file of files) {
      expect(read(file), `${file} 未使用通用命中区类`).toContain("tap-target");
    }
  });

  it("Notifications 的命中区由共享控件承载，不写页面私有命中区", () => {
    const page = read("screens/Notifications.tsx");
    // 状态筛选/动作改用共享 Segmented/Button/LinkButton（组件内部固定挂 tap-target）。
    expect(page).toContain("<Segmented");
    expect(page).toContain("<Button");
    expect(page).toContain("<LinkButton");
    // 原生按钮只允许 L1 已覆盖命中区的共享 chip 类（通知类型筛选）。
    for (const match of page.matchAll(/<button\b[\s\S]{0,200}?>/gu)) {
      expect(match[0], "原生按钮必须使用共享命中区类").toContain("chip");
    }
  });

  it("页面不再用 min-height/padding 手写命中区（代表页 CSS）", () => {
    const pages = [
      "features/rooms/rooms.css",
      "features/cabinet/definition.css",
      "features/item/add-page.css",
      "styles/family.css",
      "styles/overlays.css",
      "styles/shell.css",
    ];
    for (const file of pages) {
      const css = stripComments(read(file));
      expect(css, `${file} 仍写死 44px 命中区`).not.toMatch(
        /min-(?:width|height)\s*:\s*44px/u,
      );
    }
  });
});
