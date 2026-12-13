/**
 * scroll-audit 的通用测量/断言（供检查模块调用）。
 *
 * 从 scroll-audit.mjs 拆出，保持检查模块在 800 行以内：这里只负责
 * 「选主滚动容器 → 分段滚动 → 读取布局 → 通用断言」，页面清单与浏览器生命周期留在检查模块。
 */
import { waitForAppSettled } from "../tests/e2e/harness.mjs";

/** 会出现在自动化环境里的开发预览浮层：不参与「遮挡业务交互元素」判定。 */
export const DEV_OVERLAY_SELECTOR =
  '.device-switch, .stage__caption, .perf-hud, .home-indicator, .sync-indicator';

/** 滚动位置标签：顶部 / 中部 / 底部，与截图文件名一致。 */
export const STOPS = [
  { ratio: 0, label: '000' },
  { ratio: 0.5, label: '050' },
  { ratio: 1, label: '100' },
];

/** 注入安全区变量：无刘海 headless 环境里 `env(safe-area-inset-*)` 恒为 0，
 * 只有覆盖壳层变量才能复现真机顶部/底部预留与截图证据。
 */
export async function injectSafeArea(page, safe) {
  await page.evaluate(({ top, bottom }) => {
    const app = document.querySelector('.app, .adm-console');
    if (!app) return;
    app.style.setProperty('--safe-top', `${top}px`);
    app.style.setProperty('--safe-bottom', `${bottom}px`);
    app.style.setProperty('--safe-left', '0px');
    app.style.setProperty('--safe-right', '0px');
  }, safe);
}

export async function clearSafeArea(page) {
  await page.evaluate(() => {
    const app = document.querySelector('.app, .adm-console');
    if (!app) return;
    for (const name of ['--safe-top', '--safe-bottom', '--safe-left', '--safe-right']) {
      app.style.removeProperty(name);
    }
  });
}

/** 页面会话就绪：共享页面等 `.screen` / 脚手架，管理台等壳层根与滚动根。 */
export async function waitForPage(page, spec) {
  await page.waitForSelector('[data-admin-console], .app', { timeout: 25000 });
  if (spec.addForm) {
    await page.waitForSelector('[data-testid="add-form"]', { timeout: 20000 });
  } else if (spec.workspace) {
    await page.waitForSelector('[data-admin-console] [data-scroll-root]', { timeout: 20000 });
    await page.waitForSelector('[data-testid="admin-view-overview"]', { timeout: 20000 });
  } else {
    await page.waitForSelector('.route-layer .screen, .screen', { timeout: 20000 });
  }
  await waitForAppSettled(page, spec.settle ?? 900);
}

/**
 * 选定主滚动容器并打标记。
 * @returns {Promise<{kind: 'window'|'element', selector: string|null, max: number, pathname: string}>}
 */
export async function prepareScroller(page, spec) {
  return page.evaluate(
    ({ scrollMode, scrollSelector }) => {
      const visible = (el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const elementScrollers = [...document.querySelectorAll('*')].filter((el) => {
        if (!(el instanceof HTMLElement) || !visible(el)) return false;
        // Sheet / 对话框内部滚动不属于页面正文，选择主滚动容器时必须排除。
        if (el.closest('[role="dialog"], .sheet, .sheet, .sheet__body')) return false;
        const style = getComputedStyle(el);
        return (
          /(auto|scroll)/.test(style.overflowY) &&
          el.scrollHeight > el.clientHeight + 2 &&
          el.clientHeight > 80
        );
      });
      const windowMax = Math.max(
        0,
        (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight,
      );
      const scaffold = document.querySelector('[data-scaffold]');
      const scaffoldBody = scaffold?.querySelector('[data-scroll-root]') ?? null;
      // Workspace（管理台）没有 data-scaffold，但主区同样以 [data-scroll-root] 为唯一滚动根。
      const workspaceRoot = document.querySelector('[data-scroll-root]');
      const pickElement = () =>
        elementScrollers
          .map((el) => ({ el, rect: el.getBoundingClientRect() }))
          .filter((entry) => !scrollSelector || entry.el.matches(scrollSelector))
          .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)[0]?.el ?? null;

      const useWindow =
        !scaffold &&
        !workspaceRoot &&
        (scrollMode === 'window' ||
          (scrollMode !== 'element' && windowMax > 4 && !document.querySelector('.screen')));

      if (useWindow) {
        return { kind: 'window', selector: null, max: windowMax, pathname: location.pathname };
      }
      // 脚手架/工作区页始终标记 [data-scroll-root]：即使首帧内容还没超过视口，后续分段滚动
      // 也会基于「设置位置时」的实时 scrollHeight 计算比例，避免把 050/100 拍成同一张。
      // 管理台（/admin）没有 data-scaffold，同样以 [data-scroll-root] 为唯一滚动根。
      const element = scaffold ? scaffoldBody : (workspaceRoot ?? pickElement());
      if (!element) return { kind: 'element', selector: null, max: 0, pathname: location.pathname };
      element.setAttribute('data-scroll-audit', '1');
      const descriptor = `${element.tagName.toLowerCase()}.${String(element.className)
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .join('.')}`;
      return {
        kind: 'element',
        selector: descriptor,
        max: Math.max(0, element.scrollHeight - element.clientHeight),
        pathname: location.pathname,
      };
    },
    { scrollMode: spec.scrollMode ?? 'auto', scrollSelector: spec.scrollSelector ?? null },
  );
}

/** 设置滚动位置；ratio 为 0..1。 */
export async function setScroll(page, scroller, ratio) {
  await page.evaluate(
    ({ kind, ratio: value }) => {
      if (kind === 'window') {
        const max = Math.max(0, (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight);
        window.scrollTo(0, Math.round(max * value));
        return;
      }
      const element = document.querySelector('[data-scroll-audit="1"]');
      if (element) element.scrollTop = Math.round((element.scrollHeight - element.clientHeight) * value);
    },
    { kind: scroller.kind, ratio },
  );
  // 给滚动监听 → React 状态更新 → 吸顶遮罩重绘留出稳定时间；截图必须是最终状态。
  await page.waitForTimeout(320);
}

/**
 * 读取一次滚动位置的完整布局测量。
 * 所有判定都基于浏览器真实布局，不依赖截图肉眼判断。
 */
export async function measure(page, spec, scroller) {
  return page.evaluate(
    ({ firstBlockSelector, lastBlockSelector, scrollerKind, devOverlaySelector }) => {
      const rectOf = (el, withStyle = false) => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const value = {
          top: Math.round(rect.top * 10) / 10,
          bottom: Math.round(rect.bottom * 10) / 10,
          left: Math.round(rect.left * 10) / 10,
          right: Math.round(rect.right * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        };
        if (withStyle) {
          value.position = style.position;
          value.backgroundImage = style.backgroundImage;
          value.backgroundColor = style.backgroundColor;
          value.zIndex = style.zIndex;
          value.overflowY = style.overflowY;
        }
        return value;
      };
      const visible = (el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          Number(style.opacity) > 0.05
        );
      };
      const describe = (el) =>
        el
          ? `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).filter(Boolean).slice(0, 2).join('.')}`
          : null;

      const element =
        scrollerKind === 'element' ? document.querySelector('[data-scroll-audit="1"]') : null;
      const scrollTop = scrollerKind === 'window' ? window.scrollY : (element?.scrollTop ?? 0);
      const scrollerMetrics = element
        ? {
            scrollTop: element.scrollTop,
            scrollHeight: element.scrollHeight,
            clientHeight: element.clientHeight,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            rect: rectOf(element, true),
          }
        : {
            scrollTop: window.scrollY,
            scrollHeight: document.scrollingElement?.scrollHeight ?? 0,
            clientHeight: window.innerHeight,
            scrollWidth: document.scrollingElement?.scrollWidth ?? 0,
            clientWidth: window.innerWidth,
            rect: null,
          };

      const nav = document.querySelector(
        '.navbar, [data-scaffold] .screen__nav, [data-scaffold] .screen__header, .adm-header',
      );
      const navTitles = document.querySelector(
        '.navbar__titles, .screen__nav-titles, .adm-header__copy, .adm-header__lead',
      );
      const tabbar = document.querySelector('.tabbar');
      const fab = document.querySelector('.shell-fab');
      const footer = document.querySelector('.action-bar');
      const firstBlock = firstBlockSelector ? document.querySelector(firstBlockSelector) : null;
      const isFlow = (el) => {
        const style = getComputedStyle(el);
        return style.position !== 'absolute' && style.position !== 'fixed' && visible(el);
      };
      const directChildren = element ? [...element.children].filter(isFlow) : [];
      const lastBlock = lastBlockSelector
        ? document.querySelector(lastBlockSelector)
        : (directChildren[directChildren.length - 1] ?? null);
      const formSections = [
        ...document.querySelectorAll('.add-body .form-section, .add-body .more-panel'),
      ];

      // 固定/绝对层遮挡：只统计视口内、完整可见、且不属于 chrome 自身的交互元素。
      // 迁移页的工具栏是固定行，滚动内容会被滚动视口裁切；被裁掉的元素中心点会命中
      // 工具栏，属于裁剪而不是遮挡，因此要求元素中心落在滚动视口可见区域内。
      const scrollRoot =
        document.querySelector('[data-scaffold] [data-scroll-root]') ??
        document.querySelector('[data-scroll-root]');
      const scrollRect = scrollRoot?.getBoundingClientRect() ?? null;
      // 浮动 chrome 是设计上的覆盖层：内容可以滚到玻璃下方，不能当作「固定层遮挡」。
      // 元素是否最终可达由滚到底断言（最后交互元素在 chrome 之上 16pt）保证。
      const floatingChrome =
        document.querySelector('.app')?.getAttribute('data-chrome') === 'float';
      const interactiveSelector =
        'button, a[href], input, textarea, select, [role="button"], [data-testid="add-save"]';
      const covered = [...document.querySelectorAll(interactiveSelector)]
        .filter((el) => visible(el) && !el.disabled && el.getAttribute('aria-hidden') !== 'true')
        .filter((el) => !el.closest(devOverlaySelector))
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          if (!(rect.top >= -1 && rect.bottom <= window.innerHeight + 1)) return false;
          if (!scrollRoot || !scrollRect || !scrollRoot.contains(el)) return true;
          const centerX = rect.left + rect.width / 2;
          const centerY = rect.top + rect.height / 2;
          return (
            centerX >= scrollRect.left - 1 &&
            centerX <= scrollRect.right + 1 &&
            centerY >= scrollRect.top - 1 &&
            centerY <= scrollRect.bottom + 1
          );
        })
        .map((el) => {
          const rect = el.getBoundingClientRect();
          const centerX = rect.left + rect.width / 2;
          const centerY = rect.top + rect.height / 2;
          const hit = document.elementFromPoint(centerX, centerY);
          const hitIsSelf = hit && (hit === el || el.contains(hit) || hit.contains(el));
          if (hitIsSelf) return null;
          const blocker = hit;
          if (!blocker) return null;
          if (floatingChrome && blocker.closest('.app-chrome')) return null;
          const blockerStyle = getComputedStyle(blocker);
          return {
            element: describe(el),
            label: (el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.textContent || '')
              .trim()
              .slice(0, 24),
            blocker: describe(blocker),
            blockerPosition: blockerStyle.position,
            blockerZIndex: blockerStyle.zIndex,
            inFooter: Boolean(el.closest('.action-bar')),
          };
        })
        .filter(Boolean);

      const saveButton = document.querySelector('[data-testid="add-save"]');
      let saveHit = null;
      if (saveButton) {
        const rect = saveButton.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(centerX, centerY);
        saveHit = {
          accessible: Boolean(hit && (hit === saveButton || saveButton.contains(hit))),
          blocker: hit && hit !== saveButton && !saveButton.contains(hit) ? describe(hit) : null,
          rect: rectOf(saveButton),
        };
      }

      return {
        pathname: location.pathname,
        viewport: { width: window.innerWidth, height: window.innerHeight, dpr: devicePixelRatio },
        doc: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          scrollHeight: document.documentElement.scrollHeight,
        },
        scrollTop,
        scrolledAttr: document.querySelector('.add-screen')?.getAttribute('data-scrolled') ?? null,
        scroller: scrollerMetrics,
        nav: nav && visible(nav) ? rectOf(nav, true) : null,
        navTitles: navTitles && visible(navTitles) ? rectOf(navTitles) : null,
        tabbar: tabbar && visible(tabbar) ? rectOf(tabbar, true) : null,
        fab: fab && visible(fab) ? rectOf(fab, true) : null,
        footer: footer && visible(footer) ? rectOf(footer, true) : null,
        footerCount: document.querySelectorAll('.action-bar').length,
        firstBlock: rectOf(firstBlock, true),
        lastBlock: { element: describe(lastBlock), rect: rectOf(lastBlock) },
        addBody: rectOf(document.querySelector('.add-body'), true),
        addSections: formSections.map((entry) => ({
          element: describe(entry),
          rect: rectOf(entry),
          afterFooter: footer
            ? Boolean(footer.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING)
            : null,
        })),
        morePanel: rectOf(document.querySelector('.more-panel')),
        covered,
        saveHit,
      };
    },
    {
      firstBlockSelector: spec.firstBlock ?? null,
      lastBlockSelector: spec.lastBlock ?? null,
      scrollerKind: scroller.kind,
      devOverlaySelector: DEV_OVERLAY_SELECTOR,
    },
  );
}

/**
 * 通用滚动断言：每页每设备都执行。
 * @returns {Promise<Array<object>>} 发现的缺陷（也同步进 checker）。
 */
export async function auditScrollState({ checker, prefix, metrics, stop, scroller, spec }) {
  const findings = [];
  const fail = (label, detail) => {
    checker.check(`${prefix}：${label}`, false, detail);
    findings.push({ assertion: label, detail });
  };
  const atBottom = stop.ratio === 1;
  const noScroll = scroller.max <= 4;

  checker.check(
    `${prefix}/${stop.label}：页面已渲染（${metrics.pathname}）`,
    metrics.pathname.length > 0,
  );

  // /add 的吸顶遮罩由滚动状态驱动：首屏关闭，滚动后必须开启，否则导航会与内容文字叠在一起。
  if (metrics.scrolledAttr !== null) {
    const expected = stop.ratio > 0 ? '1' : '0';
    checker.check(
      `${prefix}/${stop.label}：/add 吸顶遮罩状态=${expected}`,
      metrics.scrolledAttr === expected,
      `data-scrolled=${metrics.scrolledAttr}`,
    );
  }

  // 横向溢出与布局位置只与静态宽度有关，只在顶部断言一次，避免同一缺陷重复计数。
  if (stop.ratio === 0) {
    const overflowX = Math.max(
      metrics.doc.scrollWidth - metrics.doc.clientWidth,
      metrics.scroller.scrollWidth - metrics.scroller.clientWidth,
    );
    if (overflowX > 1) {
      fail(
        '无横向溢出',
        `横向溢出 ${overflowX}px（doc ${metrics.doc.scrollWidth}/${metrics.doc.clientWidth}，滚动容器 ${metrics.scroller.scrollWidth}/${metrics.scroller.clientWidth}）`,
      );
    } else {
      checker.check(`${prefix}/000：无横向溢出`, true);
    }
  }

  // 顶部第一块不能被 NavBar（含可能溢出的标题/副标题）压住。
  if (stop.ratio === 0 && metrics.nav && metrics.navTitles && metrics.firstBlock) {
    const navBottom = Math.max(metrics.nav.bottom, metrics.navTitles.bottom);
    const gap = metrics.firstBlock.top - navBottom;
    if (gap < -1) {
      fail('NavBar 不遮挡首块', `首块 ${metrics.firstBlock.top}px 高于导航底部 ${navBottom}px（重叠 ${Math.abs(gap).toFixed(1)}px）`);
    } else {
      checker.check(`${prefix}/000：NavBar 不遮挡首块`, true, `间距 ${gap.toFixed(1)}px`);
    }
  }

  // 固定层位置合理：TabBar / FAB 不跑出视口；NavBar 按定位方式分别断言。
  if (stop.ratio === 0) {
    for (const [name, rect] of [
      ['TabBar', metrics.tabbar],
      ['FAB', metrics.fab],
    ]) {
      if (!rect) continue;
      if (rect.top < -1 || rect.bottom > metrics.viewport.height + 1) {
        fail(
          `${name} 位于视口内`,
          `${name} top=${rect.top} bottom=${rect.bottom} viewport=${metrics.viewport.height}`,
        );
      } else {
        checker.check(`${prefix}/000：${name} 位于视口内`, true);
      }
    }
    if (metrics.nav) {
      checker.check(
        `${prefix}/000：NavBar 位于视口内`,
        metrics.nav.top >= -1 && metrics.nav.bottom <= metrics.viewport.height + 1,
        `${metrics.nav.position} top=${metrics.nav.top} bottom=${metrics.nav.bottom}`,
      );
    }
  }

  if (metrics.nav) {
    const navFloating = metrics.nav.position === 'fixed' || metrics.nav.position === 'sticky';
    // 吸顶/固定导航在滚动过程中必须持续可见；absolute 导航会随内容滚走，是待修缺陷。
    if (navFloating) {
      checker.check(
        `${prefix}/${stop.label}：吸顶 NavBar 始终可见`,
        metrics.nav.bottom > 0,
        `top=${metrics.nav.top} bottom=${metrics.nav.bottom}`,
      );
    } else if (stop.ratio === 1 && metrics.nav.bottom <= 0) {
      fail(
        'NavBar 滚动后仍可见',
        `absolute 导航随内容滚出视口（top=${metrics.nav.top}）；应改为滚动容器内吸顶或壳层固定`,
      );
    }
  }

  // 迁移页（D2）：导航是脚手架网格行，不是滚动容器内的绝对浮层；
  // 0/50/100% 都必须仍在视口内，否则「滚动后导航消失」回归。
  if (spec.scaffoldKind && spec.scaffoldKind !== 'immersive' && metrics.nav) {
    checker.check(
      `${prefix}/${stop.label}：脚手架导航行始终可见（D2）`,
      metrics.nav.top >= -1 && metrics.nav.bottom <= metrics.viewport.height + 1,
      `${metrics.nav.position} top=${metrics.nav.top} bottom=${metrics.nav.bottom}`,
    );
    checker.check(
      `${prefix}/${stop.label}：导航行不随内容滚走（position=static）`,
      metrics.nav.position === 'static',
      metrics.nav.position,
    );
  }

  // 滚到底部（或本身无需滚动）时：最后区块完整可达，固定导航不遮挡业务交互元素。
  if (atBottom || noScroll) {
    if (!noScroll) {
      const last = metrics.lastBlock.rect;
      if (!last) {
        fail('可滚到最后区块', '未找到滚动容器内的最后一个内容块');
      } else if (last.bottom > metrics.viewport.height + 1) {
        fail('可滚到最后区块', `最后区块底部 ${last.bottom}px 超出视口 ${metrics.viewport.height}px`);
      } else {
        checker.check(`${prefix}/100：可滚到最后区块`, true, `${metrics.lastBlock.element} bottom=${last.bottom}`);
      }
    }

    const blockers = metrics.covered.filter((entry) => entry.blockerPosition !== 'static');
    if (blockers.length > 0) {
      fail(
        '固定/绝对元素不遮挡可交互元素',
        blockers
          .slice(0, 5)
          .map((entry) => `${entry.label || entry.element} 被 ${entry.blocker}(${entry.blockerPosition}) 遮挡`)
          .join('；'),
      );
    } else {
      checker.check(
        `${prefix}/${noScroll ? '000' : '100'}：固定/绝对元素不遮挡可交互元素`,
        true,
      );
    }
  }

  return findings;
}
