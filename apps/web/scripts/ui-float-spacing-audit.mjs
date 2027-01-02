/**
 * 浮动 chrome + HIG 间距的运行时断言（真实 WebKit，getBoundingClientRect / computedStyle）。
 *
 * 与截图脚本共用 isolated-browser 单实例约束；只读本地 dev server。
 * 通过标准：所有断言 pass，进程退出码 0；失败时打印明细并写 measurements.json。
 *
 * 覆盖：
 * - Home / Family（iPhone + PC）与代表性 tab（Spaces）/ pushed（Notifications）页；
 * - float 模式下 chrome 外围透明、内容延伸到 chrome 下、玻璃自身仍有材质；
 * - 滚到底后最后内容在 chrome / FAB 之上 16pt；无 chrome 页在安全区之上 16pt；
 * - 同组 12 / 组间 24 / 列表 0 的计算值；顶部 = 安全区 + 44pt 导航；触控 ≥44pt。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.UI_SHOT_BASE ?? "http://127.0.0.1:5177";
const OUT_DIR = path.resolve(
  import.meta.dirname,
  "../../../docs/progress/shots/ui-style-float-spacing",
);

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};
const PC = {
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};

/** 真机安全区无法在 headless 浏览器里读取，显式注入以验证 token 链与底部补偿。 */
const SAFE_IPHONE = { top: 47, bottom: 34 };

const PAGES = [
  {
    label: "Home",
    device: "iphone",
    route: "/",
    chrome: "float",
    chromeContent: "tabbar-fab",
    header: false,
    target: ".room-card",
    targetIndex: "last",
    homeSpacing: true,
  },
  {
    label: "Family",
    device: "iphone",
    route: "/family",
    chrome: "float",
    chromeContent: "tabbar",
    header: true,
    target: ".family-block--security",
    targetIndex: "first",
    familySpacing: true,
  },
  {
    label: "Spaces",
    device: "iphone",
    route: "/spaces",
    chrome: "float",
    chromeContent: "tabbar",
    header: true,
    target: ".spaces-content",
    targetIndex: "first",
  },
  {
    label: "Notifications",
    device: "iphone",
    route: "/notifications",
    chrome: "none",
    chromeContent: "none",
    header: false,
    nav: true,
    toolbar: true,
  },
  {
    label: "PC Home",
    device: "pc",
    route: "/",
    chrome: "none",
    chromeContent: "none",
    header: false,
    homeSpacing: true,
  },
  {
    label: "PC Family",
    device: "pc",
    route: "/family",
    chrome: "none",
    chromeContent: "none",
    header: true,
    familySpacing: true,
  },
];

const DEVICES = {
  iphone: { context: IPHONE, device: "iphone", safe: SAFE_IPHONE },
  pc: { context: PC, device: "desktop", safe: { top: 0, bottom: 0 } },
};

/** 局部调试：UI_FLOAT_PAGES=home,family 只跑匹配 label 的页面。 */
const pageFilter = (process.env.UI_FLOAT_PAGES ?? "")
  .split(",")
  .map((entry) => entry.trim().toLowerCase())
  .filter(Boolean);
const SELECTED_PAGES =
  pageFilter.length === 0
    ? PAGES
    : PAGES.filter((spec) => pageFilter.includes(spec.label.toLowerCase()));

const failures = [];
const results = [];

function check(label, ok, detail = "") {
  if (!ok) failures.push({ assertion: label, detail: String(detail) });
  return { assertion: label, ok, detail: String(detail) };
}

function near(actual, expected, tolerance = 1) {
  return typeof actual === "number" && Number.isFinite(actual)
    ? Math.abs(actual - expected) <= tolerance
    : false;
}

function round(value) {
  return typeof value === "number" ? Math.round(value * 10) / 10 : value;
}

async function openPage(browser, pageSpec) {
  const profile = DEVICES[pageSpec.device];
  const context = await browser.newContext({
    ...profile.context,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const page = await context.newPage();
  const url = `${BASE}${pageSpec.route}?mood=porcelain&still=1&device=${profile.device}`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  await page.waitForSelector("[data-scaffold]", { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  return { context, page };
}

async function injectSafeArea(page, safe) {
  await page.evaluate(({ top, bottom }) => {
    const app = document.querySelector(".app");
    if (!app) return;
    app.style.setProperty("--safe-top", `${top}px`);
    app.style.setProperty("--safe-bottom", `${bottom}px`);
    app.style.setProperty("--safe-left", "0px");
    app.style.setProperty("--safe-right", "0px");
  }, safe);
  await page.waitForTimeout(120);
}

async function readMeasurements(page, spec) {
  return page.evaluate(
    ({ target, targetIndex, safe }) => {
      const q = (selector) => document.querySelector(selector);
      const rectOf = (element) => {
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        };
      };
      const styleOf = (element) => {
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          position: style.position,
          backgroundColor: style.backgroundColor,
          backgroundImage: style.backgroundImage,
          backdropFilter: style.backdropFilter,
          webkitBackdropFilter: style.getPropertyValue("-webkit-backdrop-filter"),
          boxShadow: style.boxShadow,
          borderTopWidth: style.borderTopWidth,
          borderRadius: style.borderRadius,
          paddingBottom: style.paddingBottom,
          scrollPaddingBottom: style.scrollPaddingBottom,
          rowGap: style.rowGap,
          columnGap: style.columnGap,
          marginTop: style.marginTop,
          marginBottom: style.marginBottom,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          color: style.color,
        };
      };
      const gapOf = (selector) => {
        const element = q(selector);
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          display: style.display,
          rowGap: style.rowGap,
          columnGap: style.columnGap,
          marginTop: style.marginTop,
        };
      };
      const app = q(".app");
      const screen = q("[data-scaffold]");
      const scrollRoot = q("[data-scroll-root]");
      const chrome = q(".app-chrome");
      const nav = q("[data-scaffold] .screen__nav");
      const toolbar = q("[data-scaffold] .screen__toolbar");
      const header = q("[data-scaffold] .screen__header");
      const appTop = q(".app-top");
      const tabbar = q(".tabbar");
      const tabGlass = q(".tabbar__glass");
      const fab = q(".shell-fab");
      const sectionHeader = q(".section-header");
      const targetNodes = target ? document.querySelectorAll(target) : [];
      const targetNode =
        targetNodes.length === 0
          ? null
          : targetIndex === "last"
            ? targetNodes[targetNodes.length - 1]
            : targetNodes[0];
      const interactive = scrollRoot
        ? [...scrollRoot.querySelectorAll('a[href], button, input, textarea, select, [role="button"]')]
            .filter((element) => {
              if (element.disabled) return false;
              const rect = element.getBoundingClientRect();
              const style = getComputedStyle(element);
              return (
                rect.width > 0 &&
                rect.height > 0 &&
                style.visibility !== "hidden" &&
                style.display !== "none"
              );
            })
        : [];

      return {
        safe,
        rects: {
          app: rectOf(app),
          screen: rectOf(screen),
          scrollRoot: rectOf(scrollRoot),
          chrome: rectOf(chrome),
          nav: rectOf(nav),
          toolbar: rectOf(toolbar),
          header: rectOf(header),
          tabbar: rectOf(tabbar),
          tabGlass: rectOf(tabGlass),
          fab: rectOf(fab),
          target: rectOf(targetNode),
        },
        styles: {
          appTop: styleOf(appTop),
          nav: styleOf(nav),
          header: styleOf(header),
          chrome: styleOf(chrome),
          scrollRoot: styleOf(scrollRoot),
          tabbar: styleOf(tabbar),
          tabGlass: styleOf(tabGlass),
          fab: styleOf(fab),
          sectionHeader: styleOf(sectionHeader),
          greeting: styleOf(q("[data-testid='home-screen'] .page-head__title")),
          date: styleOf(q("[data-testid='home-screen'] .page-head__caption")),
        },
        gaps: {
          homeStack: gapOf("[data-testid='home-screen'] [data-gap='section']"),
          homeSearch: gapOf(
            "[data-testid='home-screen'] [data-direction='horizontal'][data-gap='field']",
          ),
          sectionGrid: gapOf(".section-grid"),
          roomGrid: gapOf(".room-grid"),
          familyLayout: gapOf(".family-layout"),
          familyBlock: gapOf(".family-block"),
          cardSection: gapOf(".card-section"),
          listGroup: gapOf(".list-group"),
          settingsGrid: gapOf(".settings-grid"),
        },
        chromeState: {
          chrome: app?.getAttribute("data-chrome") ?? null,
          chromeContent: app?.getAttribute("data-chrome-content") ?? null,
          display: chrome ? getComputedStyle(chrome).display : "none",
        },
        tokens: {
          screenBottomGap: getComputedStyle(app).getPropertyValue("--screen-bottom-gap").trim(),
          cardGap: getComputedStyle(app).getPropertyValue("--card-gap").trim(),
          sectionGap: getComputedStyle(app).getPropertyValue("--section-gap").trim(),
          listGap: getComputedStyle(app).getPropertyValue("--list-gap").trim(),
          navH: getComputedStyle(app).getPropertyValue("--nav-h").trim(),
          touchTarget: getComputedStyle(app).getPropertyValue("--touch-target").trim(),
          safeTop: getComputedStyle(app).getPropertyValue("--safe-top").trim(),
          safeBottom: getComputedStyle(app).getPropertyValue("--safe-bottom").trim(),
        },
        touch: {
          navCircle: rectOf(q("[data-scaffold] .nav-circle")),
          iconCircle: rectOf(q("[data-scaffold] .icon-circle")),
          tab: rectOf(q(".tab")),
          avatar: rectOf(q(".page-head__avatar-image")),
        },
        scroll: {
          viewportHeight: window.innerHeight,
          viewportWidth: window.innerWidth,
          scrollTop: scrollRoot?.scrollTop ?? 0,
          scrollHeight: scrollRoot?.scrollHeight ?? 0,
          clientHeight: scrollRoot?.clientHeight ?? 0,
        },
        interactiveCount: interactive.length,
      };
    },
    { target: spec.target ?? null, targetIndex: spec.targetIndex ?? "first", safe: DEVICES[spec.device].safe },
  );
}

async function readEndState(page) {
  await page.evaluate(() => {
    const root = document.querySelector("[data-scroll-root]");
    if (root) root.scrollTop = root.scrollHeight;
  });
  await page.waitForTimeout(200);
  return page.evaluate(() => {
    const root = document.querySelector("[data-scroll-root]");
    const chrome = document.querySelector(".app-chrome");
    const column = root?.querySelector(".page-column") ?? null;
    const rectOf = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    };
    const interactive = root
      ? [...root.querySelectorAll('a[href], button, input, textarea, select, [role="button"]')]
          .filter((element) => {
            if (element.disabled) return false;
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return (
              rect.width > 0 &&
              rect.height > 0 &&
              style.visibility !== "hidden" &&
              style.display !== "none"
            );
          })
          .sort(
            (a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom,
          )[0]
      : null;
    return {
      atBottom: root
        ? root.scrollTop + root.clientHeight >= root.scrollHeight - 2
        : false,
      column: rectOf(column),
      chrome: rectOf(chrome),
      lastInteractive: interactive
        ? {
            rect: rectOf(interactive),
            label: (
              interactive.getAttribute("aria-label") ||
              interactive.getAttribute("data-testid") ||
              interactive.textContent ||
              ""
            )
              .trim()
              .slice(0, 32),
          }
        : null,
      scrollTop: root?.scrollTop ?? 0,
      scrollHeight: root?.scrollHeight ?? 0,
      clientHeight: root?.clientHeight ?? 0,
      viewportHeight: window.innerHeight,
    };
  });
}

/** 把目标内容滚到 chrome 内，再从「TabBar 下方的玻璃区」取 elementFromPoint。 */
async function readUnderChrome(page, spec) {
  if (spec.chrome !== "float") return null;
  const target = spec.target;
  if (!target) return null;
  const positioned = await page.evaluate(
    ({ selector, index }) => {
      const root = document.querySelector("[data-scroll-root]");
      const chrome = document.querySelector(".app-chrome");
      const nodes = document.querySelectorAll(selector);
      const element = nodes.length === 0 ? null : nodes[index === "last" ? nodes.length - 1 : 0];
      if (!root || !chrome || !element) return null;
      const rootRect = root.getBoundingClientRect();
      const chromeRect = chrome.getBoundingClientRect();
      const targetRect = element.getBoundingClientRect();
      const targetTopInContent = targetRect.top - rootRect.top + root.scrollTop;
      const desiredViewportTop = window.innerHeight - 40;
      root.scrollTop = Math.max(0, targetTopInContent - (desiredViewportTop - rootRect.top));
      return {
        scrollTop: root.scrollTop,
        target: {
          top: targetRect.top,
          bottom: targetRect.bottom,
          height: targetRect.height,
        },
        chromeTop: chromeRect.top,
      };
    },
    { selector: target, index: spec.targetIndex ?? "first" },
  );
  if (!positioned) return null;
  await page.waitForTimeout(160);
  return page.evaluate(
    ({ selector, index }) => {
      const targetNodes = document.querySelectorAll(selector);
      const element =
        targetNodes.length === 0 ? null : targetNodes[index === "last" ? targetNodes.length - 1 : 0];
      const chrome = document.querySelector(".app-chrome");
      if (!element || !chrome) return null;
      const targetRect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        Math.min(
          window.innerWidth - 8,
          Math.max(8, (targetRect.left + targetRect.right) / 2),
        ),
        window.innerHeight - 3,
      );
      if (!hit) return null;
      const describe = (node) =>
        node
          ? `${node.tagName.toLowerCase()}.${String(node.className).split(/\s+/).filter(Boolean).slice(0, 2).join(".")}`
          : null;
      return {
        hit: describe(hit),
        hitInsideTarget: element.contains(hit),
        target: { top: targetRect.top, bottom: targetRect.bottom, height: targetRect.height },
        chromeTop: chrome.getBoundingClientRect().top,
        viewportHeight: window.innerHeight,
        scrollTop: document.querySelector("[data-scroll-root]")?.scrollTop ?? 0,
      };
    },
    { selector: target, index: spec.targetIndex ?? "first" },
  );
}

async function runPage(browser, spec) {
  const { context, page } = await openPage(browser, spec);
  const checks = [];
  try {
    await injectSafeArea(page, DEVICES[spec.device].safe);
    const m = await readMeasurements(page, spec);
    const end = await readEndState(page);
    const under = await readUnderChrome(page, spec);
    const viewportHeight = m.scroll.viewportHeight;
    const safeTop = m.safe.top;
    const safeBottom = m.safe.bottom;
    const screenGap = Number.parseFloat(m.tokens.screenBottomGap) || 16;
    const chromeHeight = m.rects.chrome?.height ?? 0;
    const chromeTop = m.rects.chrome?.top ?? viewportHeight;
    const chromeBottom = m.rects.chrome?.bottom ?? viewportHeight;

    // 1) chrome 策略与外围透明。
    checks.push(
      check(`${spec.label}：data-chrome 策略`, m.chromeState.chrome === spec.chrome, m.chromeState.chrome),
      check(
        `${spec.label}：data-chrome-content 形态`,
        m.chromeState.chromeContent === spec.chromeContent,
        m.chromeState.chromeContent,
      ),
    );
    if (spec.chrome === "float") {
      checks.push(
        check(
          `${spec.label}：chrome 绝对定位且贴视口底`,
          m.styles.chrome?.position === "absolute" && near(chromeBottom, viewportHeight, 1),
          `${m.styles.chrome?.position} bottom=${round(chromeBottom)}`,
        ),
        check(
          `${spec.label}：chrome 外围透明（无实色/渐变/模糊/投影）`,
          m.styles.chrome?.backgroundColor === "rgba(0, 0, 0, 0)" &&
            m.styles.chrome?.backgroundImage === "none" &&
            (m.styles.chrome?.backdropFilter ?? "none") === "none" &&
            (m.styles.chrome?.webkitBackdropFilter === "none" ||
              m.styles.chrome?.webkitBackdropFilter === "") &&
            m.styles.chrome?.boxShadow === "none" &&
            m.styles.chrome?.borderTopWidth === "0px",
          JSON.stringify(m.styles.chrome),
        ),
        check(
          `${spec.label}：滚动视口延伸至视口底（与 chrome 相交）`,
          m.rects.scrollRoot?.bottom >= viewportHeight - 1 &&
            (m.rects.scrollRoot?.bottom ?? 0) > chromeTop + 20,
          `bodyBottom=${round(m.rects.scrollRoot?.bottom)} chromeTop=${round(chromeTop)}`,
        ),
        check(
          `${spec.label}：chrome 高度 = 本体 + 底部安全区`,
          near(chromeHeight, (spec.chromeContent === "tabbar-fab" ? 136 : 74) + safeBottom, 1),
          `chromeHeight=${round(chromeHeight)} expected=${(spec.chromeContent === "tabbar-fab" ? 136 : 74) + safeBottom}`,
        ),
        check(
          `${spec.label}：滚动视口底部补偿 = chrome + 安全区 + 16`,
          Math.abs(
            (Number.parseFloat(m.styles.scrollRoot?.paddingBottom ?? "0") || 0) -
              (chromeHeight + screenGap),
          ) <= 1,
          `paddingBottom=${m.styles.scrollRoot?.paddingBottom} chromeHeight=${round(chromeHeight)} gap=${screenGap}`,
        ),
        check(
          `${spec.label}：scroll-padding 与 padding 同值`,
          m.styles.scrollRoot?.scrollPaddingBottom === m.styles.scrollRoot?.paddingBottom,
          `${m.styles.scrollRoot?.scrollPaddingBottom} vs ${m.styles.scrollRoot?.paddingBottom}`,
        ),
        check(
          `${spec.label}：TabBar 外层无实色背景`,
          m.styles.tabbar?.backgroundColor === "rgba(0, 0, 0, 0)",
          m.styles.tabbar?.backgroundColor,
        ),
        check(
          `${spec.label}：TabBar 玻璃自身有材质`,
          (m.styles.tabGlass?.backgroundImage ?? "").includes("gradient") &&
            ((m.styles.tabGlass?.backdropFilter ?? "none") !== "none" ||
              (m.styles.tabGlass?.webkitBackdropFilter ?? "").includes("blur")),
          `${m.styles.tabGlass?.backgroundImage?.slice(0, 48)} / ${m.styles.tabGlass?.backdropFilter ?? m.styles.tabGlass?.webkitBackdropFilter}`,
        ),
        check(
          `${spec.label}：TabBar / FAB 位于 chrome 内且不相交`,
          Boolean(
            m.rects.tabbar &&
              m.rects.tabbar.top >= chromeTop - 1 &&
              m.rects.tabbar.bottom <= viewportHeight + 1,
          ) &&
            (!m.rects.fab ||
              (m.rects.fab.top >= chromeTop - 1 &&
                m.rects.fab.bottom <= m.rects.tabbar.top + 1)),
          `tabbar=${JSON.stringify(m.rects.tabbar)} fab=${JSON.stringify(m.rects.fab)}`,
        ),
        check(
          `${spec.label}：内容可以绘制在 chrome 之下`,
          Boolean(
            under &&
              under.target.bottom > under.chromeTop &&
              under.target.bottom > under.viewportHeight &&
              under.hitInsideTarget,
          ),
          JSON.stringify(under),
        ),
      );
    } else {
      checks.push(
        check(
          `${spec.label}：无底部 chrome 时不渲染浮层内容`,
          m.rects.chrome === null || m.chromeState.display === "none" || chromeHeight === 0,
          JSON.stringify(m.rects.chrome),
        ),
        check(
          `${spec.label}：无 chrome 页内容补偿 = 16pt`,
          Math.abs((Number.parseFloat(m.styles.scrollRoot?.paddingBottom ?? "0") || 0) - screenGap) <= 1,
          m.styles.scrollRoot?.paddingBottom,
        ),
      );
    }

    // 2) 顶部：安全区 + 44pt 导航；无 nav 时 body 紧贴安全区/页头。
    if (spec.nav) {
      checks.push(
        check(
          `${spec.label}：导航高度 = 44pt`,
          near(m.rects.nav?.height ?? 0, 44, 0.5),
          `navHeight=${round(m.rects.nav?.height)}`,
        ),
        check(
          `${spec.label}：导航紧贴安全区，滚动视口紧贴导航/工具栏`,
          near(m.rects.nav?.top ?? -1, (m.rects.screen?.top ?? 0) + safeTop, 1) &&
            near(
              spec.toolbar ? (m.rects.toolbar?.bottom ?? -1) : (m.rects.nav?.bottom ?? -1),
              m.rects.scrollRoot?.top ?? -2,
              1,
            ),
          `navTop=${round(m.rects.nav?.top)} toolbarBottom=${round(m.rects.toolbar?.bottom)} bodyTop=${round(m.rects.scrollRoot?.top)}`,
        ),
        check(
          `${spec.label}：顶部无第二层模糊`,
          (m.styles.nav?.backdropFilter ?? "none") === "none" &&
            (m.styles.appTop?.backdropFilter ?? "none") === "none",
          `${m.styles.nav?.backdropFilter} / ${m.styles.appTop?.backdropFilter}`,
        ),
      );
    } else if (spec.header) {
      checks.push(
        check(
          `${spec.label}：滚动视口紧贴页头（无额外占位）`,
          near(m.rects.header?.bottom ?? -1, m.rects.scrollRoot?.top ?? -2, 1),
          `headerBottom=${round(m.rects.header?.bottom)} bodyTop=${round(m.rects.scrollRoot?.top)}`,
        ),
        check(
          `${spec.label}：页头无第二层模糊`,
          (m.styles.header?.backdropFilter ?? "none") === "none" &&
            (m.styles.appTop?.backdropFilter ?? "none") === "none",
          `${m.styles.header?.backdropFilter} / ${m.styles.appTop?.backdropFilter}`,
        ),
      );
    } else {
      checks.push(
        check(
          `${spec.label}：无导航时滚动视口紧贴安全区`,
          near(
            (m.rects.scrollRoot?.top ?? -1) - (m.rects.screen?.top ?? 0),
            safeTop,
            1,
          ),
          `delta=${round((m.rects.scrollRoot?.top ?? 0) - (m.rects.screen?.top ?? 0))} safeTop=${safeTop}`,
        ),
      );
    }

    // 3) 滚到底：内容/最后交互元素在边界之上 16pt。
    const expectedColumnBottom =
      spec.chrome === "float" ? chromeTop - screenGap : viewportHeight - safeBottom - screenGap;
    // 内容不足一屏时不存在「滚到底」；此时只要求内容不越过 16pt 边界。
    const contentScrollable = end.scrollHeight > end.clientHeight + 2;
    checks.push(
      check(`${spec.label}：滚动到底后已到最大位置`, end.atBottom, `scrollTop=${end.scrollTop}`),
      check(
        `${spec.label}：最后内容块在 chrome/安全区之上（可滚动页精确 16pt）`,
        contentScrollable
          ? near(end.column?.bottom ?? -1, expectedColumnBottom, 1.5)
          : (end.column?.bottom ?? Infinity) <= expectedColumnBottom + 1,
        `columnBottom=${round(end.column?.bottom)} expected=${round(expectedColumnBottom)} scrollable=${contentScrollable}`,
      ),
      check(
        `${spec.label}：最后一个交互元素可达且不被 chrome 遮挡`,
        !end.lastInteractive ||
          (end.lastInteractive.rect.bottom ?? Infinity) <= expectedColumnBottom + 1,
        `${end.lastInteractive?.label} bottom=${round(end.lastInteractive?.rect.bottom)} limit=${round(expectedColumnBottom)}`,
      ),
    );

    // 4) 间距 token 的计算值。
    if (spec.homeSpacing) {
      checks.push(
        check(
          `${spec.label}：区块 24 / 搜索行 8 / 区块网格 24 / 房间卡 12 / 列表 0`,
          m.gaps.homeStack?.rowGap === "24px" &&
            m.gaps.homeSearch?.rowGap === "8px" &&
            m.gaps.sectionGrid?.rowGap === "24px" &&
            m.gaps.roomGrid?.rowGap === "12px" &&
            m.gaps.roomGrid?.columnGap === "12px" &&
            m.gaps.cardSection?.rowGap === "12px" &&
            m.gaps.listGroup?.rowGap === "0px",
          JSON.stringify(m.gaps),
        ),
      );
    }
    if (spec.familySpacing) {
      checks.push(
        check(
          `${spec.label}：区块 24 / 区块内 12 / 列表组 0`,
          m.gaps.familyLayout?.rowGap === "24px" &&
            m.gaps.familyBlock?.rowGap === "12px" &&
            m.gaps.cardSection?.rowGap === "12px" &&
            m.gaps.listGroup?.rowGap === "0px" &&
            m.styles.sectionHeader?.marginTop === "0px" &&
            m.styles.sectionHeader?.marginBottom === "0px",
          JSON.stringify(m.gaps),
        ),
      );
    }

    // 5) 触控与语义字号（iPhone 为例）。
    if (spec.device === "iphone") {
      checks.push(
        check(
          `${spec.label}：--touch-target = 44pt`,
          m.tokens.touchTarget === "44px",
          m.tokens.touchTarget,
        ),
        check(
          `${spec.label}：导航/页头圆钮 ≥ 44pt`,
          Boolean(
            m.touch.navCircle
              ? near(m.touch.navCircle.width, 44, 0.5) && near(m.touch.navCircle.height, 44, 0.5)
              : !m.touch.iconCircle ||
                  (near(m.touch.iconCircle.width, 44, 0.5) &&
                    near(m.touch.iconCircle.height, 44, 0.5)),
          ),
          JSON.stringify(m.touch.navCircle ?? m.touch.iconCircle),
        ),
        check(
          `${spec.label}：Tab 触控高度 ≥ 44pt`,
          !m.touch.tab || (m.touch.tab.height ?? 0) >= 44,
          `tabHeight=${round(m.touch.tab?.height)}`,
        ),
        check(
          `${spec.label}：页头标题使用 Page title 24/30/700`,
          !m.styles.greeting ||
            (m.styles.greeting.fontSize === "24px" && m.styles.greeting.fontWeight === "700"),
          `${m.styles.greeting?.fontSize}/${m.styles.greeting?.fontWeight}`,
        ),
      );
    }

    results.push({
      label: spec.label,
      route: spec.route,
      device: spec.device,
      chrome: m.chromeState,
      safe: m.safe,
      tokens: m.tokens,
      gaps: m.gaps,
      styles: {
        chrome: m.styles.chrome,
        tabbar: m.styles.tabbar,
        tabGlass: m.styles.tabGlass,
        fab: m.styles.fab,
        nav: m.styles.nav,
        header: m.styles.header,
        scrollRoot: m.styles.scrollRoot,
        sectionHeader: m.styles.sectionHeader,
        greeting: m.styles.greeting,
      },
      rects: m.rects,
      scroll: m.scroll,
      end,
      underChrome: under,
      checks,
    });
    console.log(
      `${spec.label}: ${checks.filter((entry) => entry.ok).length}/${checks.length} checks passed`,
    );
  } finally {
    await context.close();
  }
}

const browser = await launchIsolatedBrowser();
try {
  for (const spec of SELECTED_PAGES) {
    try {
      await runPage(browser, spec);
    } catch (error) {
      // 单个页面失败不丢其它页面的测量结果；退出码仍为 1。
      failures.push({
        assertion: `${spec.label}：运行时测量异常`,
        detail: error instanceof Error ? error.message : String(error),
      });
      console.error(`${spec.label}: measurement failed — ${error instanceof Error ? error.message : error}`);
    }
  }
} finally {
  await browser.close();
}

await mkdir(OUT_DIR, { recursive: true });
await writeFile(
  path.join(OUT_DIR, "measurements.json"),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), failures, pages: results }, null, 2)}\n`,
  "utf8",
);

if (failures.length > 0) {
  console.log(`=== ${failures.length} FAILURES ===`);
  for (const failure of failures) {
    console.log(`- ${failure.assertion}: ${failure.detail}`);
  }
  process.exitCode = 1;
} else {
  console.log("=== ALL FLOAT / SPACING CHECKS PASSED ===");
}
