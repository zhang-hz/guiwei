/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss, tokenValue, tokenValueIn } from "../../styles/token-source";

/**
 * 壳层样式契约（安全区 / 视口高度 / 滚动唯一性 / 宽屏 / 减少动态 / 键盘焦点）。
 *
 * 这些是视觉与无障碍的硬约束，单测无法渲染真实安全区与容器查询，因此直接对
 * 样式源文件做契约断言：删掉这些规则时测试失败，避免「样式静默回退」。
 *
 * 注意：Vitest 默认不处理 CSS 内容（`?raw` 会得到空串），所以这里直接读源文件。
 */
function readCss(relativePath: string): string {
  return readFileSync(resolve(import.meta.dirname, "../..", relativePath), "utf8");
}

/**
 * 取出单条选择器的声明块并折叠空白，避免 `toContain` 命中别的规则里的同名声明。
 * 断言针对声明本身，所以不依赖缩进/换行形式。
 */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return "";
  const end = css.indexOf("}", start);
  if (end === -1) return "";
  return css.slice(start, end).replace(/\s+/gu, " ");
}

describe("壳层样式契约", () => {
  it("安全区：只在壳层声明 --safe-*，页面通过脚手架行消费", () => {
    const tokens = readTokenCss();
    expect(tokens).toContain("--safe-top: env(safe-area-inset-top, 0px)");
    expect(tokens).toContain("--screen-top-gap: var(--sp-1)");
    expect(tokens).toContain("--screen-top-inset: calc(var(--safe-top) + var(--screen-top-gap))");
    expect(tokens).toContain("--screen-safe-top: var(--screen-top-inset)");
    // 测试注入：--screen-safe-* 与 --safe-* 必须声明在同一元素上才会重新求值。
    expect(tokens).toContain(".workspace {");

    const shell = readCss("styles/shell.css");
    expect(shell).toContain("var(--screen-safe-top)");
    expect(shell).toContain("var(--screen-safe-bottom)");
    expect(shell).toContain("var(--safe-bottom)");
    expect(shell).toContain(".app-chrome");
    // 顶部光学留白三档收紧为 4 / 8 / 16，安全区本身不变（--safe-top 仍由壳层注入）。
    expect(shell).toContain("--screen-top-gap: var(--sp-1)");
    expect(shell).toContain("--screen-top-gap: var(--sp-2)");
    expect(shell).toContain("--screen-top-gap: var(--sp-4)");
  });

  it("视口矩形：--app-h 渐进到 dvh，运行期锚定可见视口矩形且不采用最大视口", () => {
    const tokens = readTokenCss();
    // 不支持 dvh 的浏览器回退 vh；支持时切到 dvh。
    expect(tokenValue("--app-h")).toBe("100vh");
    expect(tokens).toContain("@supports (height: 100dvh)");
    expect(tokenValueIn("@supports (height: 100dvh) :: :root", "--app-h")).toBe("100dvh");
    // iOS 主屏模式的 100vh 可能大于真实可视高度；max(100vh,100dvh) 会把壳层撑出屏幕、
    // 裁掉底部 TabBar/FAB，因此该变体必须不再存在。
    expect(tokens).not.toContain("max(100vh, 100dvh)");
    expect(tokens).not.toContain("--p-vp-standalone-h");

    const invariants = readCss("styles/layout-invariants.css");
    expect(invariants).toContain("height: var(--app-h)");
    // 根节点底色跟随当前页面表面，不再是固定 --bg-1（固定色会造成顶部固定色带）。
    expect(invariants).toContain("background-color: var(--surface-underpage)");

    expect(readCss("app/styles/app-shell.css")).toContain("height: var(--app-h)");

    // 运行期兜底：dvh 仍与真实可视区域不一致时，用 innerHeight/visualViewport 实测矩形覆盖。
    const anchor = readFileSync(resolve(import.meta.dirname, "../providers/viewport-anchor.ts"), "utf8");
    expect(anchor).toContain("visualViewport");
    expect(anchor).toContain("innerHeight");
    expect(anchor).toContain('setProperty("--app-h"');
    expect(anchor).toContain('setProperty("--app-w"');
    expect(anchor).toContain("dataset.appViewport");
    expect(anchor).toContain("visualOffsetTop");
    expect(anchor).toContain("resolveViewportKeyboardPhase");
    // 键盘打开/拖动与失焦恢复都来自 visualViewport 事件与焦点事件，不在页面或 Sheet 内各自修补。
    expect(anchor).toContain('addEventListener("resize"');
    expect(anchor).toContain('addEventListener("scroll"');
    expect(anchor).toContain('addEventListener("focusout"');
    // 首次渲染前就锚定（入口装配调用），避免首帧按偏大的 vh 画到底部裁切。
    expect(readCss("app/main.tsx")).toContain("applyViewportHeightAnchor()");

    // 生产壳层固定到实测矩形；无脚本时属性不存在，仍回退到 width/height 100% 与 --app-h 的 dvh。
    const shell = readCss("app/styles/app-shell.css");
    expect(shell).toContain(':root[data-app-viewport="anchored"] .app.app--standalone');
    const anchored = ruleBody(
      shell,
      ':root[data-app-viewport="anchored"] .app.app--standalone',
    );
    expect(anchored).toContain("position: fixed");
    expect(anchored).toContain("top: var(--app-top, 0px)");
    expect(anchored).toContain("left: var(--app-left, 0px)");
    expect(anchored).toContain("width: var(--app-w, 100%)");
    expect(anchored).toContain("height: var(--app-h, 100%)");
  });

  it("表面体系：路由/页面声明一种表面基调，根节点与系统 chrome 单点同步", () => {
    // 深色取景路由在壳层登记表里声明（页面渲染前即生效）。
    const surface = readCss("app/shell/shell-surface.ts");
    expect(surface).toContain('["/scan", "scan"]');
    expect(surface).toContain("resolveScreenSurface");
    expect(surface).toContain("resolveRouteSurface");

    // 页面外底色是语义 token：默认纸面，深色取景表面由 data-surface 覆盖。
    expect(tokenValue("--surface-underpage")).toBe("#f7f2e9");
    const themes = readCss("styles/tokens/themes.css");
    expect(themes).toContain(':root[data-surface="camera"]');
    expect(themes).toContain("--surface-underpage: var(--surface-camera-bg)");
    expect(themes).toContain(':root[data-surface="scan"]');
    expect(themes).toContain("--surface-underpage: var(--surface-scan-bg)");

    // 壳层把同一个基调写给 .app 与根节点/theme-color。
    const deviceShell = readCss("app/shell/DeviceShell.tsx");
    expect(deviceShell).toContain("resolveScreenSurface(location.pathname, shellChrome.surface)");
    expect(deviceShell).toContain("useSurfaceTheme(surface)");
    expect(deviceShell).toContain("data-surface={surface}");

    const hook = readCss("app/shell/use-surface-theme.ts");
    expect(hook).toContain("dataset.surface");
    expect(hook).toContain('meta[name="theme-color"]');
    expect(hook).toContain("--surface-underpage");

    // 首帧兜底与安装元数据同色，不做固定暖瓷别的色值。
    const html = readFileSync(resolve(import.meta.dirname, "../../../index.html"), "utf8");
    expect(html).toContain('<meta name="theme-color" content="#f7f2e9" />');
    const manifest = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "../../../public/manifest.webmanifest"), "utf8"),
    ) as { theme_color?: string; background_color?: string };
    expect(manifest.theme_color).toBe("#f7f2e9");
    expect(manifest.background_color).toBe("#f7f2e9");
  });

  it("唯一滚动视口：脚手架第 4 行是 [data-scroll-root]，文档不滚动", () => {
    const shell = readCss("styles/shell.css");
    expect(shell).toContain(".screen[data-scaffold] .screen__body");
    expect(shell).toContain("overflow-x: clip");
    expect(shell).toContain("overflow-y: auto");
    expect(shell).toContain("overscroll-behavior: contain");

    const invariants = readCss("styles/layout-invariants.css");
    expect(invariants).toContain("overflow: hidden");
    expect(invariants).toContain("overscroll-behavior: none");
  });

  it("底部 chrome 浮动在内容上：两行网格 + 绝对定位，内容延伸至其下", () => {
    const shell = readCss("styles/shell.css");
    expect(shell).toContain('data-chrome="float"');
    expect(shell).toContain("grid-template-rows: auto minmax(0, 1fr)");
    expect(ruleBody(shell, ".app-chrome")).toContain("position: relative");
    expect(ruleBody(shell, '.app[data-chrome="float"] .app-chrome')).toContain("position: absolute");
    // 整条 chrome 容器不得画实色/渐变/模糊；材质只在 TabBar/FAB 自己的 .glass 上。
    expect(ruleBody(shell, ".app-chrome")).toContain("background: transparent");
    expect(ruleBody(shell, ".app-chrome")).toContain("backdrop-filter: none");
    expect(ruleBody(shell, ".app-chrome")).toContain("background-image: none");

    // 内容滚动视口补偿到 chrome 顶边之上 16pt。
    expect(shell).toContain("--screen-bottom-gap");
    expect(shell).toContain("calc(var(--chrome-h) + var(--safe-bottom) + var(--screen-bottom-gap))");
  });

  it("顶部固定 chrome 使用页面底色、无白雾；FormOutline 吸顶不被覆盖", () => {
    const shell = readCss("styles/shell.css");
    const nav = ruleBody(shell, ".screen[data-scaffold] .screen__nav");
    // 导航行高度单一契约：44pt 内容槽 + 上下固定避让（--nav-row-h），无页面级 second tier。
    expect(nav).toContain("height: var(--nav-row-h)");
    expect(nav).toContain("min-height: var(--nav-row-h)");
    expect(shell).not.toContain("--nav-row-h-roomy");
    // 固定导航/页头/工具栏统一页面根底色，不再用白色玻璃/渐变遮住内容。
    expect(nav).toContain("background: var(--surface-underpage)");
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__header")).toContain(
      "background: var(--surface-underpage)",
    );
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__toolbar")).toContain(
      "background: var(--surface-underpage)",
    );
    expect(nav).toContain("backdrop-filter: none");
    expect(ruleBody(shell, ".app-top")).toContain("backdrop-filter: none");
    // 旧长渐隐/白玻璃材质全部停用：DOM 层不再产生可见填充或模糊。
    expect(shell).not.toContain("--screen-glass-fade");
    expect(shell).not.toContain("backdrop-filter: blur");
    expect(shell).not.toContain("--glass-fill");
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__scroll-fade")).toContain("display: none");
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__chrome-glass-blur")).toContain(
      "display: none",
    );
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__chrome-glass::before")).toContain(
      "display: none",
    );
    // 固定行底边始终有一条 1px 实色分隔线；材质容器不接管指针，不覆盖滚动内容。
    const separator = ruleBody(shell, ".screen[data-scaffold] .screen__chrome-glass::after");
    expect(separator).toContain("height: 1px");
    expect(separator).toContain("background: var(--separator)");
    expect(separator).not.toContain("gradient");
    expect(separator).toContain("opacity: 1");
    // tab 页隐藏该线；pushed 页保留（见下一条）。
    expect(shell).toContain(
      ".screen[data-scaffold].screen--tab .screen__chrome-glass::after",
    );
    expect(
      ruleBody(
        shell,
        ".screen[data-scaffold].screen--tab .screen__chrome-glass::after",
      ),
    ).toContain("display: none");
    expect(shell).not.toContain('[data-scrolled="1"] .screen__chrome-glass::after');
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__chrome-glass")).toContain(
      "pointer-events: none",
    );
    // 相机/扫码沉浸表面保持透明，不被页面底色覆盖。
    expect(shell).toContain(':root[data-surface="camera"]');
    expect(shell).toContain(':root[data-surface="scan"]');
    // FormOutline 仍是滚动视口内的 sticky 单行，由共享层负责高度与 z；
    // 顶部 chrome 只在固定行内画 1px 分隔，不进入滚动视口。
    const outline = readCss("components/layout/FormOutline.module.css");
    expect(ruleBody(outline, ".root")).toContain("position: sticky");
    // 吸顶行与固定导航/页头之间保留 4pt 呼吸；仍为 sticky 单行，不贴死导航底线。
    expect(ruleBody(outline, ".root")).toContain("top: var(--sp-1)");
    expect(ruleBody(outline, ".root")).toContain("z-index: var(--z-local-4)");
    // 壳层不再渲染独立氛围层：顶部“额外一层模糊”没有可再叠的载体。
    expect(shell).not.toContain("app-glow");
    const base = readCss("styles/base.css");
    expect(base).not.toContain(".app-glow");
    // 唯一背景层是 .app-bg：壳层容器与 standalone 覆盖不再重复画同一条渐变。
    const bg = ruleBody(base, ".app-bg");
    expect(bg).toContain("var(--bg-gradient)");
    expect(bg).toContain("var(--surface-underpage)");
    expect(ruleBody(base, ".app")).not.toContain("background: var(--bg-gradient)");
    expect(ruleBody(readCss("app/styles/app-shell.css"), ".app.app--standalone")).not.toContain(
      "background: var(--bg-gradient)",
    );
    expect(ruleBody(base, ".app")).toContain("background: transparent");
    // 顶部装饰滤镜层（filter: blur）不得回到 base.css。
    expect(base).not.toMatch(/filter:\s*blur/);
    // chrome 内 TabBar/FAB 消费唯一底部公式，与 Home 指示条保持距离。
    expect(ruleBody(shell, ".app-chrome .tabbar")).toContain("bottom: var(--tabbar-bottom)");
    expect(ruleBody(shell, ".app-chrome .shell-fab")).toContain(
      "bottom: calc(var(--tabbar-bottom) + var(--tabbar-h) + var(--fab-gap))",
    );
  });

  it("真机主屏模式隐藏设备框、状态栏与 Home 指示条（REQ-0997）", () => {
    expect(readCss("styles/base.css")).toContain("@media (display-mode: standalone)");
    // 设备外框/全屏降级唯一 owner 是 wide-device-preview.css（预览层）。
    expect(readCss("styles/wide-device-preview.css")).toContain(
      "@media (display-mode: standalone) and (min-width: 760px)",
    );
    expect(readCss("styles/base.css")).toContain(".home-indicator");
  });

  it("宽屏布局：设备档媒体查询 + 700px 容器断点 + 900px 侧栏断点", () => {
    expect(readCss("styles/responsive.css")).toContain("@container app (min-width: 700px)");
    expect(readCss("styles/wide-shell.css")).toContain("@container app (min-width: 700px)");
    expect(readCss("styles/wide-shell.css")).toContain("(pointer: coarse)");
    expect(readCss("styles/wide-sidebar.css")).toContain("@container app (max-width: 899px)");
    // 壳层不发布宽度判定属性；侧栏列由结构属性自证。
    expect(readCss("styles/shell.css")).toContain('[data-sidebar="1"] .app-body');
    expect(readCss("styles/shell.css")).not.toContain("data-wide");
  });

  it("平板竖屏：脚手架由顶部行消费安全区，不再写 92px 页面留白", () => {
    const shell = readCss("styles/shell.css");
    expect(shell).toContain('data-topbar="tablet"');
    // 平板竖屏顶部行已让出安全区：脚手架第 1 行只补光学留白。
    expect(shell).toContain("--screen-top-inset: var(--screen-top-gap)");
    // 旧推入页仍保留 92px 兼容规则；新脚手架页面不依赖它。
    expect(readCss("styles/tablet-navigation.css")).toContain(".app--tablet-portrait .screen--tab");
  });

  it("壳层状态由显式 data-* 驱动，不再从内容结构反推", () => {
    const shell = readCss("styles/shell.css");
    expect(shell).toContain('.app[data-chrome-state="hidden"] .tabbar,');
    expect(ruleBody(shell, '.app[data-fab-state="hidden"] .shell-fab')).toContain("opacity: 0");
    expect(ruleBody(shell, '.app[data-chrome-state="hidden"] .home-indicator')).toContain(
      "opacity: 0",
    );
    expect(ruleBody(shell, '.app[data-surface="camera"] .app-bg')).toContain(
      "var(--surface-camera-bg)",
    );
    expect(ruleBody(shell, '.app[data-surface="scan"] .app-bg')).toContain(
      "var(--surface-scan-bg)",
    );

    // 页面只声明 surface，壳层负责解析（页面声明 / 路由登记）并落到 .app 的 data-* 属性上。
    const screen = readCss("components/layout/ScreenScaffold.tsx");
    expect(screen).toContain("claimSurface");
    const deviceShell = readCss("app/shell/DeviceShell.tsx");
    expect(deviceShell).toContain("data-surface={surface}");
    expect(deviceShell).toContain('data-sheet-open={shellChrome.sheetOpen ? "1" : "0"}');
  });

  it("减少动态：系统偏好与家庭设置两条来源都关闭动画", () => {
    // 全局降级块已拆到 utilities 层：base 入口只 @import，规则本体在 reduced-motion.css。
    const base = readCss("styles/base.css");
    expect(base).toContain('@import "./reduced-motion.css"');
    const reduced = readCss("styles/reduced-motion.css");
    expect(reduced).toContain("@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain(':root[data-still="1"]');
  });

  it("键盘焦点可见：保留 :focus-visible 焦点环，不被全局 outline:0 吞掉", () => {
    const css = readCss("styles/layout-invariants.css");
    expect(css).toContain(":focus-visible");
    expect(css).toContain("outline: 2px solid var(--accent)");
  });

  it("tab 页顶部留白：壳层只提供 inset，不重置 PageHeader 组件内部 8px", () => {
    const shell = readCss("styles/shell.css");
    // 壳层页头行自身不加上内边距（inset 由脚手架第 1 行承担）。
    expect(ruleBody(shell, ".screen[data-scaffold] .screen__header")).toContain("padding: 0");
    // 但必须保留组件内部 8px 上内边距，否则无 caption 的页头（家庭页）首个字形贴住安全区。
    const head = ruleBody(shell, ".screen[data-scaffold] .screen__header .page-head");
    expect(head).toContain("padding: var(--sp-2) 2px var(--screen-bottom-gap)");
    expect(ruleBody(readCss("styles/page-head.css"), ".page-head")).toContain(
      "padding: var(--sp-2) 2px var(--sp-4)",
    );
  });

  it("浮动任务胶囊：有胶囊时内容末端预留其占位，列表最后一项能滚到胶囊之上", () => {
    const shell = readCss("styles/shell.css");
    expect(shell).toContain("--task-pill-h:");
    expect(shell).toContain("--screen-actions-h:");
    const body = ruleBody(shell, '.app[data-task-pill="1"] .screen[data-scaffold] .screen__body');
    expect(body).toContain("--task-pill-reserve");
    expect(body).toContain("--screen-actions-h");
    // 浮动 chrome（tab 页）下胶囊抬到 TabBar 之上，预留量同步换基。
    expect(
      ruleBody(
        shell,
        '.app[data-task-pill="1"][data-chrome="float"] .screen[data-scaffold] .screen__body',
      ),
    ).toContain("--task-pill-reserve");
  });
});
