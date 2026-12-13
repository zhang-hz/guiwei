/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss, tokenValue, tokenValueIn } from "./token-source";

/**
 * 材质层契约（Liquid Glass / HIG 功能层规范）。
 *
 * 这些约束无法靠组件单测覆盖（CSS 计算值、backdrop-filter、z 序、命中区都是浏览器行为），
 * 因此直接对样式源文件做契约断言：删掉数值源、把浮层改回实色、绕过 token 写 blur，
 * 都会让测试失败，避免「材质系统静默退回逐页补丁」。
 *
 * 命名口径：
 * - 功能层 = 悬浮/常驻的导航、浮层、HUD、轻提示；必须是材质（.glass 或其 token 消费）。
 * - 内容层 = 列表、卡片、表单；必须是实色 surface。
 */
function read(relativePath: string): string {
  return readFileSync(resolve(import.meta.dirname, "..", relativePath), "utf8");
}

/** 去掉注释，避免命中注释里的示例代码。 */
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

describe("材质数值源（tokens.css）", () => {
  const tokens = readTokenCss();

  it("三档材质各有模糊/饱和/填充比例数值源", () => {
    for (const tier of ["thin", "regular", "thick"] as const) {
      expect(tokens).toContain(`--glass-blur-${tier}:`);
      expect(tokens).toContain(`--glass-sat-${tier}:`);
      expect(tokens).toContain(`--glass-fill-${tier}-1:`);
      expect(tokens).toContain(`--glass-fill-${tier}-2:`);
    }
  });

  it("受光/厚度/噪点/投影与选中片 token 齐备", () => {
    for (const name of [
      "--glass-tint",
      "--glass-specular",
      "--glass-rim",
      "--glass-edge-dark",
      "--glass-noise",
      "--glass-drop-1",
      "--glass-drop-2",
      "--material-select-1",
      "--material-select-2",
      "--scrim",
      "--scrim-strong",
      "--scrim-blur",
    ]) {
      expect(tokens).toContain(`${name}:`);
    }
  });

  it("三套视觉方向只改色相与受光，不各自复制粘贴填充色", () => {
    // 每个方向都必须给 --glass-tint；允许出现三次（porcelain/studio/dusk）。
    const tintDeclarations = tokens.match(/--glass-tint:/gu) ?? [];
    expect(tintDeclarations.length).toBeGreaterThanOrEqual(3);
  });

  it("data-glass 三档降级只改数值源，且 reduced/opaque 都覆盖 blur 与填充", () => {
    const reduced = ruleBody(tokens, ':root[data-glass="reduced"]');
    expect(reduced).toContain("--glass-blur-regular:");
    expect(reduced).toContain("--glass-fill-regular-1:");
    expect(tokenValueIn(':root[data-glass="opaque"]', "--glass-blur-regular")).toBe("0px");
    expect(tokenValueIn(':root[data-glass="opaque"]', "--glass-fill-regular-1")).toBe("100%");
    expect(tokenValueIn(':root[data-glass="opaque"]', "--glass-noise")).toBe("0");
  });

  it("系统降低透明度有独立回退（不依赖家庭设置）", () => {
    expect(tokens).toContain("@media (prefers-reduced-transparency: reduce)");
  });

  it("层叠 token 覆盖功能层全部层级，且不使用旧的 30/32 错层", () => {
    for (const name of [
      "--z-content",
      "--z-chrome",
      "--z-nav",
      "--z-tabbar",
      "--z-fab",
      "--z-hud",
      "--z-overlay",
      "--z-sheet",
      "--z-toast",
      "--z-update",
      "--z-system",
    ]) {
      expect(tokens).toContain(`${name}:`);
    }
    // 浮层必须高于 chrome，否则 Sheet 会被 TabBar 盖住。
    expect(tokenValue("--z-overlay")).toMatch(/^1[0-9][0-9]$/u);
  });
});

describe("玻璃材质实现（glass.css）", () => {
  const glass = read("styles/glass.css");

  it("六层结构齐备：模糊 + 渐变填充 + rim + 内阴影 + 外阴影 + 噪点", () => {
    const base = ruleBody(glass, ".glass");
    expect(base).toContain("backdrop-filter: blur(var(--glass-blur))");
    expect(base).toContain("linear-gradient(180deg, var(--glass-top), var(--glass-bottom))");
    expect(base).toContain("inset 0 0 0 1px var(--glass-rim)");
    expect(base).toContain("var(--glass-drop-1)");
    expect(glass).toContain(".glass::before");
    expect(glass).toContain(".glass::after");
    expect(glass).toContain("var(--glass-noise)");
  });

  it("三档与功能层语义类都只选档，不写死模糊/透明度", () => {
    expect(ruleBody(glass, ".glass--thin")).toContain("--glass-blur: var(--glass-blur-thin)");
    expect(ruleBody(glass, ".glass--thick")).toContain("--glass-blur: var(--glass-blur-thick)");
    for (const selector of [".glass--hud", ".glass--accent", ".glass--select", ".glass--bar", ".glass--sheet"]) {
      expect(glass).toContain(`${selector} {`);
    }
    // 禁止在材质实现里出现裸像素模糊（数值必须来自 token）；@supports 的特性探测除外。
    expect(stripComments(glass)).not.toMatch(/backdrop-filter: blur\((?!var\(|1px\))/u);
  });

  it("Sheet 承载正文：填充接近不透明，避免下层页面页脚/卡片以残影透出", () => {
    const sheet = ruleBody(glass, ".glass--sheet");
    // 仍保留渐变/受光/rim 与模糊（不改成实色），只把填充比例收到接近不透明。
    expect(sheet).toContain("--glass-fill-1: 100%");
    expect(sheet).toContain("--glass-fill-2: 100%");
    expect(sheet).toContain("--glass-top: var(--glass-tint)");
    // 不透明填充下实时模糊不可见；Sheet 常覆盖 3D canvas，去掉无收益的离屏合成。
    expect(sheet).toContain("backdrop-filter: none");
    expect(ruleBody(glass, ".glass--thick")).toContain("--glass-blur: var(--glass-blur-thick)");
  });

  it("降级路径完备：opaque、系统降低透明度、不支持 backdrop-filter、减少动态", () => {
    expect(glass).toContain(':root[data-glass="opaque"] .glass');
    expect(glass).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(glass).toContain("@supports not (");
    expect(glass).toContain("@media (prefers-reduced-motion: reduce)");
    expect(glass).toContain(':root[data-still="1"] .glass-interactive:active');
  });
});

describe("功能层禁止实色背景", () => {
  /** 功能层选择器 → 所在文件；这些规则体内不得出现实色 background。 */
  const functionalLayers: Array<[string, string]> = [
    [".tabbar__glass", "styles/navigation.css"],
    [".search-launcher", "styles/navigation.css"],
    [".search", "styles/navigation.css"],
    [".sheet", "styles/overlays.css"],
    [".toast", "styles/overlays.css"],
    [".segmented", "styles/overlays.css"],
    [".shell-fab", "styles/shell-fab.css"],
    [".tablet-tabbar", "styles/tablet-navigation.css"],
    [".desk-palette", "styles/desktop.css"],
    [".toast", "components/desktop/ToastHost.module.css"],
  ];

  it.each(functionalLayers)("%s 不写 background/backdrop-filter", (selector, file) => {
    const body = ruleBody(read(file), selector);
    expect(body, `${selector} 未在 ${file} 中找到`).not.toBe("");
    expect(body).not.toMatch(/background:\s*(var\(--surface\)|#fff|#ffffff|white)/u);
    expect(body).not.toContain("backdrop-filter");
  });

  it("Sheet 与 Toast 由组件挂材质类，而不是在样式里改成实色", () => {
    const sheet = read("components/layout/Sheet.tsx");
    expect(sheet).toContain("glass glass--thick glass--sheet");
    const overlays = read("components/Overlays.tsx");
    expect(overlays).toContain("glass glass--thick glass--bar");
  });

  it("TabBar 材质由组件挂 .glass，选中片读 --material-select-*", () => {
    expect(read("platform/shells/PhoneTabBar.tsx")).toContain("tabbar__glass glass");
    const navigation = stripComments(read("styles/navigation.css"));
    expect(ruleBody(navigation, ".tab__pill")).toContain("var(--material-select-1)");
  });

  it("命令面板与快捷键帮助使用厚材质档", () => {
    expect(read("components/desktop/CommandPalette.tsx")).toContain("glass glass--thick");
    expect(read("components/desktop/ShortcutHelp.tsx")).toContain("glass glass--thick");
    const desktop = stripComments(read("styles/desktop.css"));
    expect(desktop).not.toMatch(/background:\s*color-mix\(in oklab, var\(--surface\) 97%/u);
  });

  it("同屏功能层不各自手写 backdrop-filter（只允许材质模块与暗色取景）", () => {
    const allowed = new Set(["styles/glass.css", "components/surfaces/scan/ScanHud.module.css"]);
    const files = [
      "styles/navigation.css",
      "styles/overlays.css",
      "styles/shell-fab.css",
      "styles/tablet-navigation.css",
      "styles/wide-sidebar.css",
      "styles/desktop.css",
      "styles/home.css",
      "styles/page-head.css",
      "styles/primitives.css",
      "styles/controls.css",
    ];
    for (const file of files) {
      if (allowed.has(file)) continue;
      const css = stripComments(read(file));
      // 允许消费 token（blur(var(--glass-blur))），禁止裸像素模糊值。
      expect(css, `${file} 不应写死模糊半径`).not.toMatch(/backdrop-filter:\s*blur\((?!var\()/u);
    }
  });
});

describe("推入页材质边界（物品 / 添加 / 新建柜 / 模型生成 / 房间）", () => {
  /** 页面根与页面私有样式：外层容器透明由壳层契约承担，功能层不写实时模糊。 */
  const pages: Array<[string, string, string]> = [
    ["物品详情", "screens/ItemDetail.tsx", "styles/item.css"],
    ["添加物品", "screens/AddItem.tsx", "features/item/add-page.css"],
    ["新建柜子", "screens/NewCabinet.tsx", "features/cabinet/definition.css"],
    ["房间管理", "screens/Rooms.tsx", "features/rooms/rooms.css"],
  ];

  it.each(pages)("%s 使用 ScreenScaffold 作为唯一根结构", (_label, screen) => {
    expect(read(screen)).toContain("ScreenScaffold");
    expect(read(screen)).not.toContain("<NavBar");
  });

  it("页面根透明契约唯一在壳层：页面私有样式不再各自声明根背景", () => {
    const shell = stripComments(read("styles/layout-wide.css")) + stripComments(read("styles/shell.css"));
    // 页面根背景统一由壳层 .app-bg 承担：脚手架根不声明背景（页面不得自绘）。
    expect(shell).toContain("background: transparent");
    for (const [label, , cssFile] of pages) {
      const css = stripComments(read(cssFile));
      expect(css, `${label} 不得写 backdrop-filter`).not.toContain("backdrop-filter");
      expect(css, `${label} 页面私有样式不得自绘页面根背景`).not.toContain("background: transparent");
    }
  });

  it("物品长按菜单是玻璃浮层，不是实色面板", () => {
    expect(read("features/item/components/ItemContextMenu.tsx")).toContain("glass glass--thick");
    const actions = stripComments(read("features/item/item-actions.css"));
    const menuModule = stripComments(read("components/screens/ItemActions.module.css"));
    const panel = ruleBody(menuModule, ".menuPanel");
    expect(panel).not.toBe("");
    expect(panel).not.toContain("background:");
    expect(panel).not.toContain("backdrop-filter");
    expect(ruleBody(actions, ".item-menu")).toContain("var(--z-overlay)");
    expect(ruleBody(menuModule, ".menuPanel")).not.toContain("backdrop-filter");
  });


  it("五页的表单/列表结构走公共原语，而不是页面私有 form-row 拼装", () => {
    const itemDetail = read("screens/ItemDetail.tsx");
    for (const primitive of ["<CardSection", "<FormField", "<ActionBar", "<ItemPlacementSummary", "<ItemInfoSection"]) {
      expect(itemDetail, `物品详情应使用 ${primitive}`).toContain(primitive);
    }
    // 添加物品表单拆成「骨架（AddItemForm）+ 字段分组（AddItemFormFields/ItemInfoFields）」，
    // 字段仍由共享 FormField 承担；分类/标签继续走共享 TaxonomyFields。
    const addItemForm = read("features/item/components/AddItemForm.tsx");
    expect(addItemForm, "添加物品表单应使用分组骨架").toContain("<FieldGroup");
    expect(addItemForm, "添加物品表单应使用吸顶分组大纲").toContain("<FormOutline");
    expect(addItemForm, "添加物品表单应使用共享 TaxonomyFields").toContain("<TaxonomyFields");
    for (const file of [
      "features/item/components/AddItemFormFields.tsx",
      "features/item/components/ItemInfoFields.tsx",
    ]) {
      expect(read(file), `${file} 应使用 FormField`).toContain("<FormField");
    }
    const primitivePages: Array<[string, string]> = [
      ["新建/编辑柜子", "screens/NewCabinet.tsx"],
      ["房间编辑面板", "features/rooms/components/RoomEditorSheet.tsx"],
    ];
    for (const [label, file] of primitivePages) {
      const source = read(file);
      expect(source, `${label} 应使用 FormField`).toContain("<FormField");
      // 其余页面继续以 ChipsScroller 承载单选候选。
      expect(source, `${label} 应使用 <ChipsScroller`).toContain("<ChipsScroller");
    }
    expect(read("features/rooms/components/RoomEditorSheet.tsx")).not.toContain('className="form-row"');
    expect(read("features/item/components/ItemEditSheet.tsx")).not.toContain('className="form-row"');
  });
});

describe("层叠与触控（HIG 44pt）", () => {
  it("功能层 z-index 走 token，不写裸数字", () => {
    expect(ruleBody(read("styles/navigation.css"), ".tabbar")).toContain("z-index: var(--z-tabbar)");
    expect(ruleBody(read("styles/overlays.css"), ".sheet")).toContain("z-index: var(--z-sheet)");
    // 层级与定位由容器唯一承担（内容层不定位）：Toast 容器拿 token，内容只做外观。
    expect(ruleBody(read("styles/overlays.css"), ".toast-host")).toContain("z-index: var(--z-toast)");
    expect(ruleBody(read("styles/overlays.css"), ".toast-host")).toContain("pointer-events: none");
    expect(ruleBody(read("styles/overlays.css"), ".toast-host")).toContain("position: absolute");
    expect(ruleBody(read("styles/overlays.css"), '.toast-host[data-fixed="1"]')).toContain(
      "position: fixed",
    );
    expect(ruleBody(read("styles/shell-fab.css"), ".shell-fab")).toContain("z-index: var(--z-fab)");
    expect(ruleBody(read("styles/overlays.css"), ".sheet-scrim")).toContain("z-index: var(--z-overlay)");
  });

  it("命中区扩到 44pt：集中在一处，且不含 .glass 元素（::after 与噪点冲突）", () => {
    const invariants = read("styles/layout-invariants.css");
    expect(invariants).toContain("min-width: var(--touch-target)");
    expect(invariants).toContain("min-height: var(--touch-target)");
    // inset 百分比相对包含块的错误写法不得回归。
    expect(invariants).not.toContain("inset: max(0px, calc((var(--touch-target) - 100%) / 2))");
    for (const selector of [
      ".sheet__close",
      ".search__clear",
      ".segmented__item",
      ".switch",
      ".btn--sm",
      ".section-header__action",
    ]) {
      expect(invariants).toContain(selector);
    }
    expect(invariants).toContain(":where(.icon-circle, .nav-circle)");
  });

  it("主要控件不低于 44pt 或已纳入命中区扩容器", () => {
    const controls = stripComments(read("styles/controls.css"));
    expect(ruleBody(controls, ".btn")).toContain("height: var(--button-h-md)");
    expect(ruleBody(controls, ".nav-circle")).toContain("width: 40px");
    // 圆钮视觉 40pt，命中区由 layout-invariants 的 min-* 补足 44pt。
    expect(read("styles/layout-invariants.css")).toContain("min-width: var(--touch-target)");
    // 导航圆钮在脚手架内按 --nav-h（44pt）渲染。
    expect(read("styles/shell.css")).toContain("width: var(--nav-h)");
  });

  it("Tab 与列表行高度满足触控与 HIG 行高", () => {
    expect(ruleBody(read("styles/navigation.css"), ".tab")).toContain("height: var(--tab-strip-h)");
    expect(ruleBody(read("styles/controls.css"), ".list-row")).toContain("min-height: 48px");
  });
});
