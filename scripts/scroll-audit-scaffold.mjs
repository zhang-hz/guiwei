/**
 * L2 壳层运行时审查（供 scroll-audit 调用）。
 *
 * 从 scroll-audit.mjs 拆出，保持检查模块在 800 行以内，并让后续 layout-audit 检查复用同一组断言。
 */
/**
 * 新壳层（ScreenScaffold）运行时审查：唯一滚动根、chrome 浮层、安全区注入、
 * 导航/页头不压首块、背景连续、无页面级 fixed，以及底部安全区契约：
 * - 滚动脚手架四行网格：滚动视口铺到视口真实底边，滚动中内容可穿过底部安全区；
 * - 底部安全区不是布局保留行：`.screen__safe-bottom` 在滚动脚手架中 display:none，
 *   只由内容末端内边距与浮层偏移消费；
 * - 末端 padding = 浮层本体 + 安全区 + 固定呼吸（无浮层时 = 安全区 + 呼吸）；
 * - `--screen-safe-bottom` 在所有页面唯一取值，不按 chrome 状态清零；
 * - 沉浸页（不滚动）是唯一保留底部安全区布局行的变体。
 *
 * 安全区在无刘海 WebKit 中恒为 0，必须通过 --safe-* 变量注入才能复现真机布局；
 * 这也同时验证了「--screen-safe-* 与 --safe-* 声明在同一元素」的 token 链。
 */
export async function auditScaffold({ checker, prefix, page, spec, safe }) {
  const findings = [];
  const check = (label, ok, detail = '') => {
    checker.check(`${prefix}：${label}`, ok, detail);
    if (!ok) findings.push({ assertion: label, detail: String(detail) });
  };

  const hasScaffold = await page.evaluate(() => Boolean(document.querySelector('[data-scaffold]')));
  if (!hasScaffold) return findings;

  const injectSafeArea = (values) =>
    page.evaluate(({ top, bottom }) => {
      const app = document.querySelector('.app, [data-admin-console]');
      if (!app) return;
      app.style.setProperty('--safe-top', `${top}px`);
      app.style.setProperty('--safe-bottom', `${bottom}px`);
      app.style.setProperty('--safe-left', '0px');
      app.style.setProperty('--safe-right', '0px');
    }, values);

  const clearSafeArea = () =>
    page.evaluate(() => {
      const app = document.querySelector('.app, [data-admin-console]');
      if (!app) return;
      for (const name of ['--safe-top', '--safe-bottom', '--safe-left', '--safe-right']) {
        app.style.removeProperty(name);
      }
    });

  await injectSafeArea(safe);
  // 等待安全区 token 真正生效（高负载/字体稳定前可能晚于 120ms；只等待布局，不改变断言口径）。
  await page
    .waitForFunction(
      (expected) => {
        const row = document.querySelector('[data-scaffold] .screen__safe-top');
        return row === null || Math.abs(row.getBoundingClientRect().height - expected) <= 1;
      },
      safe.top,
      { timeout: 3000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(80);

  try {
    const structure = await page.evaluate(({ firstBlockSelector }) => {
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
      const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        };
      };
      const describe = (el) =>
        el
          ? `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).filter(Boolean).slice(0, 2).join('.')}`
          : null;
      const devSelector =
        '.device-switch, .stage__caption, .perf-hud, .home-indicator, .sync-indicator, .update-prompt';
      const app = document.querySelector('.app');
      const chrome = document.querySelector('.app-chrome');
      const body = document.querySelector('[data-scaffold] [data-scroll-root]');
      const scaffold = document.querySelector('[data-scaffold]');
      const scrollRoots = [...document.querySelectorAll('[data-scroll-root]')].filter(visible);
      const nav = document.querySelector('[data-scaffold] .screen__nav, [data-scaffold] .screen__header');
      const safeTopRow = document.querySelector('[data-scaffold] .screen__safe-top');
      const tabbar = document.querySelector('.app-chrome .tabbar');
      const fab = document.querySelector('.app-chrome .shell-fab');
      const firstBlock = firstBlockSelector ? document.querySelector(firstBlockSelector) : null;
      const fixed = [...document.querySelectorAll('*')]
        .filter((el) => visible(el) && getComputedStyle(el).position === 'fixed')
        .filter((el) => !el.closest(devSelector))
        .map(describe);
      const otherVerticalScrollers = [...document.querySelectorAll('*')]
        .filter((el) => {
          if (!(el instanceof HTMLElement) || !visible(el) || el === body) return false;
          // Sheet / 对话框内部滚动属于浮层契约，不是页面正文的第二滚动根。
          if (
            el.closest(
              '[data-hscroll], .sheet__body, .admin-sidebar, .admin-main, [role="dialog"], .batch-result__list',
            )
          ) {
            return false;
          }
          const style = getComputedStyle(el);
          return (
            /(auto|scroll)/.test(style.overflowY) &&
            el.scrollHeight > el.clientHeight + 2 &&
            el.clientHeight > 60
          );
        })
        .map(describe);

      const injectedSafeBottom = app
        ? Number.parseFloat(getComputedStyle(app).getPropertyValue('--safe-bottom')) || 0
        : 0;

      return {
        app: rectOf(app),
        chrome: rectOf(chrome),
        body: rectOf(body),
        nav: rectOf(nav),
        firstBlock: rectOf(firstBlock),
        safeTopRow: rectOf(safeTopRow),
        tabbar: rectOf(tabbar),
        fab: rectOf(fab),
        scaffoldKind: scaffold?.getAttribute('data-scaffold') ?? null,
        scrollRoots: scrollRoots.length,
        regionScaffolds: document.querySelectorAll('[data-scaffold]').length,
        routeLayers: document.querySelectorAll('[data-route-key]').length,
        chromeState: app?.getAttribute('data-chrome') ?? null,
        chromeContent: app?.getAttribute('data-chrome-content') ?? null,
        screenBottomGap: app
          ? Number.parseFloat(
              getComputedStyle(app).getPropertyValue('--screen-bottom-gap'),
            ) || 16
          : 16,
        screenSafeTop: app ? getComputedStyle(app).getPropertyValue('--screen-safe-top').trim() : '',
        safeTopVar: app ? getComputedStyle(app).getPropertyValue('--safe-top').trim() : '',
        safeBottomVar: app ? getComputedStyle(app).getPropertyValue('--safe-bottom').trim() : '',
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        htmlBackground: getComputedStyle(document.documentElement).backgroundColor,
        appBackgroundImage: app ? getComputedStyle(app).backgroundImage : '',
        chromeBackground: chrome ? getComputedStyle(chrome).backgroundColor : '',
        chromeDisplay: chrome ? getComputedStyle(chrome).display : 'none',
        documentScrollable:
          (document.scrollingElement?.scrollHeight ?? 0) > window.innerHeight + 1,
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
        otherVerticalScrollers,
        fixed,
        /*
         * 底部安全区契约的运行时输入：安全区 token、末端 padding、浮层几何与
         * 期望末端 padding（在页面内按可见浮层反推，Node 侧只做比较）。
         */
        screenSafeBottom: app
          ? getComputedStyle(app).getPropertyValue('--screen-safe-bottom').trim()
          : '',
        safeBottomRow: rectOf(scaffold?.querySelector('.screen__safe-bottom') ?? null),
        safeBottomRowDisplay: (() => {
          const row = scaffold?.querySelector('.screen__safe-bottom');
          return row ? getComputedStyle(row).display : null;
        })(),
        bodyPaddingBottom: body ? Number.parseFloat(getComputedStyle(body).paddingBottom) || 0 : 0,
        bodyScrollPaddingBottom: body
          ? Number.parseFloat(getComputedStyle(body).scrollPaddingBottom) || 0
          : 0,
        dock: rectOf(scaffold?.querySelector('.screen__dock') ?? null),
        hasDock: scaffold?.getAttribute('data-dock') === '1',
        hasTaskPill: app?.getAttribute('data-task-pill') === '1',
        injectedSafeBottom,
        expectedPadding: (() => {
          const padding = body ? Number.parseFloat(getComputedStyle(body).paddingBottom) || 0 : 0;
          if (!body) return { value: padding, formula: '无滚动视口' };
          const safe = injectedSafeBottom;
          const measuredGap = app
            ? Number.parseFloat(getComputedStyle(app).getPropertyValue('--screen-bottom-gap')) || 16
            : 16;
          const chromeRect = chrome && getComputedStyle(chrome).display !== 'none'
            ? chrome.getBoundingClientRect()
            : null;
          const dockEl = scaffold?.querySelector('.screen__dock') ?? null;
          const dockRect = dockEl ? dockEl.getBoundingClientRect() : null;
          const pillEl = app?.getAttribute('data-task-pill') === '1'
            ? [...document.querySelectorAll('[data-task-pill="1"]')].find((el) => el !== app) ?? null
            : null;
          const viewport = window.innerHeight;
          if (pillEl) {
            /*
             * 任务胶囊公式按 token 反推（胶囊自身高度/预留量/抵扣项都由壳层变量给出，
             * 展开与收起两种姿态的占位不同，不能只看胶囊 rect）。
             */
            const resolve = (name) => {
              const probe = document.createElement('div');
              probe.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;width:var(${name})`;
              (app ?? document.body).appendChild(probe);
              const value = Number.parseFloat(getComputedStyle(probe).width);
              probe.remove();
              return Number.isFinite(value) ? value : 0;
            };
            const reserve = resolve('--task-pill-reserve');
            const pillH = resolve('--task-pill-h');
            const actionsH = resolve('--screen-actions-h');
            if (app?.getAttribute('data-chrome') === 'float') {
              return {
                value:
                  resolve('--chrome-h') + safe + resolve('--sp-3') + reserve + pillH +
                  resolve('--sp-2') - actionsH,
                formula: 'chrome 本体 + 安全区 + 间距 + 任务胶囊 + 呼吸',
              };
            }
            return {
              value: safe + resolve('--sp-4') + reserve + pillH + resolve('--sp-2') - actionsH,
              formula: '安全区 + 间距 + 任务胶囊 + 呼吸',
            };
          }
          if (app?.getAttribute('data-chrome') === 'float' && chromeRect) {
            return {
              value: chromeRect.height + measuredGap,
              formula: 'chrome 本体 + 安全区 + 呼吸',
            };
          }
          if (scaffold?.getAttribute('data-dock') === '1' && dockRect) {
            return {
              value: dockRect.height + (viewport - dockRect.bottom) + measuredGap,
              formula: '浮动坞本体 + 坞间距 + 安全区 + 呼吸',
            };
          }
          return { value: safe + measuredGap, formula: '安全区 + 呼吸' };
        })(),
      };
    }, { firstBlockSelector: spec.firstBlock ?? null });

    check(
      '唯一滚动视口 [data-scroll-root]',
      structure.scrollRoots === 1,
      `found=${structure.scrollRoots}`,
    );
    check(
      '文档本身不滚动',
      structure.documentScrollable === false,
      `scrollHeight>${structure.viewportHeight}`,
    );
    check(
      '页面内无第二个纵向滚动容器',
      structure.otherVerticalScrollers.length === 0,
      structure.otherVerticalScrollers.join(', '),
    );
    check('当前路由只有一个转场层', structure.routeLayers === 1, `layers=${structure.routeLayers}`);
    if (spec.scaffoldKind) {
      check(
        '脚手架类型与路由类型一致',
        structure.scaffoldKind === spec.scaffoldKind,
        `data-scaffold=${structure.scaffoldKind}，期望 ${spec.scaffoldKind}`,
      );
    }
    check(
      '应用铺满视口（背景连续）',
      Boolean(
        structure.app &&
          structure.app.top <= 1 &&
          structure.app.bottom >= structure.viewportHeight - 1 &&
          structure.app.left <= 1 &&
          structure.app.right >= structure.viewportWidth - 1,
      ),
      JSON.stringify(structure.app),
    );
    check(
      'body 透明、html 有兜底色、app 有渐变',
      structure.bodyBackground === 'rgba(0, 0, 0, 0)' &&
        structure.htmlBackground !== 'rgba(0, 0, 0, 0)' &&
        /gradient/u.test(structure.appBackgroundImage),
      `body=${structure.bodyBackground} html=${structure.htmlBackground} app=${structure.appBackgroundImage.slice(0, 40)}`,
    );
    check(
      '安全区注入生效（--screen-safe-top 随 --safe-top 重算）',
      structure.safeTopVar === `${safe.top}px` &&
        structure.screenSafeTop === `${safe.top}px` &&
        (!structure.safeTopRow || Math.abs(structure.safeTopRow.height - safe.top) <= 1),
      `safeTop=${structure.safeTopVar} screenSafeTop=${structure.screenSafeTop} row=${structure.safeTopRow?.height}`,
    );
    const isFloat = structure.chromeState === 'float';
    if (structure.chromeState && structure.chromeState !== 'none') {
      check(
        '底部 chrome 存在且贴视口底',
        Boolean(
          structure.chrome &&
            structure.chromeDisplay !== 'none' &&
            structure.chrome.bottom >= structure.viewportHeight - 1,
        ),
        JSON.stringify(structure.chrome),
      );
      if (isFloat) {
        check(
          '浮动 chrome 内容延伸至其下方（滚动视口与 chrome 相交）',
          Boolean(
            structure.body &&
              structure.chrome &&
              structure.body.bottom >= structure.viewportHeight - 1 &&
              structure.body.bottom > structure.chrome.top + 20,
          ),
          `bodyBottom=${structure.body?.bottom} chromeTop=${structure.chrome?.top}`,
        );
        check(
          '浮动 chrome 外层透明（无实色条）',
          structure.chromeBackground === 'rgba(0, 0, 0, 0)',
          structure.chromeBackground,
        );
      } else {
        check(
          '内容区在 chrome 之上结束（不相交）',
          Boolean(
            structure.body &&
              structure.chrome &&
              structure.body.bottom <= structure.chrome.top + 1,
          ),
          `bodyBottom=${structure.body?.bottom} chromeTop=${structure.chrome?.top} safeBottom=${safe.bottom}`,
        );
      }
      for (const [name, rect] of [
        ['TabBar', structure.tabbar],
        ['FAB', structure.fab],
      ]) {
        if (!rect) continue;
        check(
          `${name} 位于底部 chrome 内`,
          rect.top >= structure.chrome.top - 1 && rect.bottom <= structure.viewportHeight + 1,
          `${name} top=${rect.top} bottom=${rect.bottom} chromeTop=${structure.chrome.top}`,
        );
        if (!isFloat) {
          check(
            `${name} 不与滚动视口相交`,
            Boolean(structure.body && rect.top >= structure.body.bottom - 1),
            `${name} top=${rect.top} bodyBottom=${structure.body?.bottom}`,
          );
        }
      }
    }
    // 四行滚动脚手架：滚动视口必须铺到视口真实底边，底部安全区不是布局保留行。
    const isImmersive = structure.scaffoldKind === 'immersive';
    if (structure.body && !isImmersive) {
      check(
        '滚动视口铺到视口真实底边（底部安全区不是布局保留行）',
        structure.body.bottom >= structure.viewportHeight - 1,
        `bodyBottom=${structure.body.bottom} viewport=${structure.viewportHeight} safeBottom=${safe.bottom}`,
      );
    }
    if (structure.nav) {
      check(
        '导航/页头不压滚动视口（固定行）',
        Boolean(structure.body && structure.nav.bottom <= structure.body.top + 1),
        `navBottom=${structure.nav.bottom} bodyTop=${structure.body?.top}`,
      );
      // 新脚手架导航本体固定 44pt；安全区由第一行承担，不再叠加内边距。
      if (structure.nav.height > 0 && structure.nav.height < 50) {
        check(
          '导航行高度为 44pt（安全区之外无第二层占位）',
          Math.abs(structure.nav.height - 44) <= 1,
          `navHeight=${structure.nav.height}`,
        );
      }
    }
    if (structure.firstBlock) {
      check(
        '安全区注入后首块不被状态栏/刘海裁切',
        structure.firstBlock.top >= safe.top - 1,
        `firstBlockTop=${structure.firstBlock.top} safeTop=${safe.top}`,
      );
    }
    /*
     * 底部安全区契约。旧口径要求「滚动视口底部不进入底部安全区」；新口径正好相反：
     * 滚动视口铺到视口真实底边、滚动中内容穿过安全区，静止态由内容末端 padding
     * 让位「浮层本体 + 安全区 + 固定呼吸」。两类页面（滚动脚手架 / 沉浸页）的断言
     * 必须同时成立，不能只改一侧。
     */
    check(
      '底部安全区 token 单一取值（chrome 状态不清零 --screen-safe-bottom）',
      structure.screenSafeBottom === `${safe.bottom}px`,
      `--screen-safe-bottom=${structure.screenSafeBottom} 注入 --safe-bottom=${safe.bottom}px`,
    );
    if (isImmersive) {
      check(
        '沉浸页保留底部安全区布局行',
        Boolean(
          structure.safeBottomRow &&
            structure.safeBottomRowDisplay !== 'none' &&
            Math.abs(structure.safeBottomRow.height - safe.bottom) <= 1,
        ),
        `display=${structure.safeBottomRowDisplay} height=${structure.safeBottomRow?.height} safeBottom=${safe.bottom}`,
      );
      check(
        '沉浸页内容区在底部安全区行之前结束',
        Boolean(
          structure.body &&
            structure.safeBottomRow &&
            structure.body.bottom <= structure.safeBottomRow.top + 1,
        ),
        `bodyBottom=${structure.body?.bottom} safeBottomTop=${structure.safeBottomRow?.top}`,
      );
      check(
        '沉浸页滚动视口末端不外扩安全区（padding-bottom: 0）',
        structure.bodyPaddingBottom <= 1,
        `paddingBottom=${structure.bodyPaddingBottom}`,
      );
    } else if (structure.body) {
      check(
        '滚动脚手架无底部安全区保留行（.screen__safe-bottom 不参与布局）',
        structure.safeBottomRowDisplay === null || structure.safeBottomRowDisplay === 'none',
        `display=${structure.safeBottomRowDisplay} height=${structure.safeBottomRow?.height ?? 'null'}`,
      );
      check(
        '滚动视口末端 padding = 浮层本体 + 安全区 + 呼吸（无浮层时 = 安全区 + 呼吸）',
        Math.abs(structure.bodyPaddingBottom - structure.expectedPadding.value) <= 1,
        `padding=${structure.bodyPaddingBottom} expected=${structure.expectedPadding.value}（${structure.expectedPadding.formula}）`,
      );
      check(
        'scroll-padding-bottom 与末端 padding 一致（键盘/锚点让位）',
        Math.abs(structure.bodyScrollPaddingBottom - structure.bodyPaddingBottom) <= 1,
        `scrollPadding=${structure.bodyScrollPaddingBottom} padding=${structure.bodyPaddingBottom}`,
      );
    }

    /*
     * 滚动中内容穿过安全区：只有滚动视口真的铺到视口底边、且安全区没有变成布局
     * 保留行时才成立。取「内容末端正好压到视口底边」等若干滚动位置，断言至少
     * 有一个可见内容块与安全区带相交；内容不足一屏时按夹具跳过。
     */
    const sweep = await page.evaluate(
      ({ injectedSafeBottom }) => {
        const root = document.querySelector('[data-scaffold] [data-scroll-root]');
        const scaffold = document.querySelector('[data-scaffold]');
        if (!root || !scaffold) return { skipped: '无滚动视口' };
        if (scaffold.getAttribute('data-scaffold') === 'immersive') return { skipped: '沉浸页不滚动' };
        if (!(injectedSafeBottom > 0)) return { skipped: '当前设备档无底部安全区' };
        const max = root.scrollHeight - root.clientHeight;
        if (max <= 4) return { skipped: '内容未超过视口' };
        const padding = Number.parseFloat(getComputedStyle(root).paddingBottom) || 0;
        const viewport = window.innerHeight;
        const bandTop = viewport - injectedSafeBottom;
        const describe = (el) => {
          const cls = String(el.className || '')
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .join('.');
          return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`;
        };
        const stops = [
          ...new Set(
            [
              Math.round(max - padding),
              Math.round(max * 0.5),
              Math.round(max * 0.25),
              Math.round(max * 0.75),
            ].map((stop) => Math.max(0, Math.min(max, stop))),
          ),
        ];
        for (const stop of stops) {
          root.scrollTop = stop;
          // 读取几何会强制布局，确保 scrollTop 已生效。
          root.getBoundingClientRect();
          const hits = [];
          for (const el of root.querySelectorAll('.page-column *')) {
            const rect = el.getBoundingClientRect();
            if (rect.width < 4 || rect.height < 4) continue;
            const style = getComputedStyle(el);
            if (
              style.visibility === 'hidden' ||
              style.display === 'none' ||
              Number(style.opacity) < 0.05
            ) {
              continue;
            }
            if (rect.bottom <= bandTop + 1 || rect.top >= viewport - 1) continue;
            hits.push({
              element: describe(el),
              top: Math.round(rect.top * 10) / 10,
              bottom: Math.round(rect.bottom * 10) / 10,
            });
            if (hits.length >= 3) break;
          }
          if (hits.length > 0) return { stop, bandTop, viewport, stops, hits };
        }
        return { stop: null, bandTop, viewport, stops, hits: [] };
      },
      { injectedSafeBottom: safe.bottom },
    );
    if (sweep.skipped) {
      checker.skip('滚动中内容穿过底部安全区（视口铺到底边）', sweep.skipped);
    } else {
      check(
        '滚动中内容穿过底部安全区（视口铺到底边）',
        sweep.hits.length > 0,
        sweep.hits.length > 0
          ? `stop=${sweep.stop}/${sweep.stops.join('/')} bandTop=${sweep.bandTop} hits=${sweep.hits
              .map((hit) => `${hit.element}[${hit.top},${hit.bottom}]`)
              .join(', ')}`
          : `bandTop=${sweep.bandTop} viewport=${sweep.viewport} stops=${sweep.stops.join('/')} 无可见内容进入安全区带`,
      );
    }

    check(
      '页面无 position: fixed 固定层',
      structure.fixed.length === 0,
      structure.fixed.join(', '),
    );

    // 滚到底：内容与最后交互元素都必须落在 chrome/安全区之上。
    await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      if (root) root.scrollTop = root.scrollHeight;
    });
    await page.waitForTimeout(200);

    const end = await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      const chrome = document.querySelector('.app-chrome');
      const column = root?.querySelector('.page-column') ?? null;
      const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
      };
      const interactive = root
        ? [...root.querySelectorAll('a[href], button, input, textarea, select, [role="button"]')]
            .filter((el) => {
              const r = el.getBoundingClientRect();
              const s = getComputedStyle(el);
              return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
            })
            .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0]
        : null;
      const chromeRect =
        chrome && getComputedStyle(chrome).display !== 'none' ? rectOf(chrome) : null;
      return {
        atBottom: root
          ? root.scrollTop + root.clientHeight >= root.scrollHeight - 2
          : false,
        scrollable: root ? root.scrollHeight > root.clientHeight + 4 : false,
        column: rectOf(column),
        chrome: chromeRect,
        viewportHeight: window.innerHeight,
        lastInteractive: interactive
          ? {
              rect: rectOf(interactive),
              label: (
                interactive.getAttribute('aria-label') ||
                interactive.getAttribute('data-testid') ||
                interactive.textContent ||
                ''
              )
                .trim()
                .slice(0, 24),
            }
          : null,
      };
    });

    // 浮动 chrome 以 chrome 顶边为界；无 chrome 页以安全区顶边为界；两者都留 16pt。
    const chromeTop = end.chrome?.top ?? end.viewportHeight - safe.bottom;
    const bottomLimit = chromeTop - structure.screenBottomGap;
    check('滚动到底后已到最大位置', end.atBottom, `column=${JSON.stringify(end.column)}`);
    check(
      '最后内容块完整在 chrome/安全区之上 16pt',
      Boolean(end.column && end.column.bottom <= bottomLimit + 1),
      `columnBottom=${end.column?.bottom} limit=${bottomLimit} chromeTop=${chromeTop}`,
    );
    /*
     * 末端让位必须回到 `.screen__body` 的 padding-bottom：上一条断言对浮动坞 /
     * 任务胶囊页只给 chrome/安全区上界，这里用实际 padding 收紧下界，避免过度留白。
     * 用上界比较以兼容最后一个内容块自带的 margin collapsing。
     */
    const expectedEndBottom = end.viewportHeight - structure.bodyPaddingBottom;
    check(
      '滚到底末端不超过「浮层本体 + 安全区 + 呼吸」',
      Boolean(end.column && end.column.bottom <= expectedEndBottom + 1),
      `columnBottom=${end.column?.bottom} expected=${expectedEndBottom} padding=${structure.bodyPaddingBottom}`,
    );
    check(
      '最后一个交互元素可达且不被 chrome 遮挡',
      !end.lastInteractive || end.lastInteractive.rect.bottom <= bottomLimit + 1,
      `${end.lastInteractive?.label} bottom=${end.lastInteractive?.rect.bottom} limit=${bottomLimit}`,
    );

    await page.evaluate(() => {
      const root = document.querySelector('[data-scaffold] [data-scroll-root]');
      if (root) root.scrollTop = 0;
    });
    await page.waitForTimeout(80);
  } finally {
    await clearSafeArea();
    await page.waitForTimeout(80);
  }

  return findings;
}

