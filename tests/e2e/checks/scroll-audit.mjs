/**
 * 全屏滚动 UI 审查（/add 表单遮挡回归 + 全部共享页面滚动抽检）。
 * 断言：单一主滚动容器、NavBar 不遮首块、固定层不遮交互元素、可滚到最后区块；
 * /add 另验 footer 唯一/static/无底色/在全部区块后、more-panel 与保存按钮可达。
 * W3 的列表/沉浸页另有专项断言（见 scripts/scroll-audit-w3.mjs）。
 * 产物：docs/progress/shots/ui-layout-w3/<page>-<device>-<scroll>.png 与 findings.json。
 * 仅 dev 可运行（preview 无后端会话）；注册后：node tests/e2e/run.mjs --check scroll-audit。
 */

import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { REPO_ROOT } from '../config.mjs';
import { gotoApp, openPage } from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';
import { auditScaffold } from '../../../scripts/scroll-audit-scaffold.mjs';
import { auditAddForm, auditMorePanelToggle } from '../../../scripts/scroll-audit-add.mjs';
import {
  auditEndAction,
  auditEndFooter,
  auditRequiredSelectors,
} from '../../../scripts/scroll-audit-w2.mjs';
import { auditAbsentSelectors, auditW3Page } from '../../../scripts/scroll-audit-w3.mjs';
import { auditW4Page } from '../../../scripts/scroll-audit-w4.mjs';
import { auditWorkspace } from '../../../scripts/scroll-audit-w5.mjs';
import {
  auditScrollState,
  clearSafeArea,
  injectSafeArea,
  measure,
  prepareScroller,
  setScroll,
  STOPS,
  waitForPage,
} from '../../../scripts/scroll-audit-page.mjs';

export const meta = {
  name: 'scroll-audit',
  title: '全屏滚动 UI 审查：/add 表单遮挡与所有页面滚动到底',
  heavy: true,
  needsBrowser: true,
};


/** 截图与缺陷清单位置（进度型文档，允许保存证据截图）。 */
const SHOT_DIR = process.env.SCROLL_AUDIT_SHOT_DIR
  ? path.resolve(REPO_ROOT, process.env.SCROLL_AUDIT_SHOT_DIR)
  : path.join(REPO_ROOT, 'docs/progress/shots/ui-scroll-audit');

/** 设备档：与 device-matrix 的权威定义一致；safe 为无刘海环境下的注入值。 */
const DEVICES = {
  iphone: {
    label: 'iPhone',
    param: 'iphone',
    context: canonicalContext('iphone'),
    safe: { top: 47, bottom: 34 },
  },
  pc: {
    label: 'PC',
    param: 'desktop',
    context: canonicalContext('pc'),
    safe: { top: 0, bottom: 0 },
  },
  'ipad-portrait': {
    // iPad 竖屏：管理台的页签条收窄为横向可滚动入口；安全区取 iPad 的 24/20。
    label: 'iPad 竖屏',
    param: 'ipad-portrait',
    context: canonicalContext('ipad-portrait'),
    safe: { top: 24, bottom: 20 },
  },
  'ipad-landscape': {
    // iPad 横屏：1194px 宽回到「侧栏固定列 + 主区滚动」，与 PC 同构。
    label: 'iPad 横屏',
    param: 'ipad-landscape',
    context: canonicalContext('ipad-landscape'),
    safe: { top: 24, bottom: 20 },
  },
  'iphone-keyboard': {
    // 键盘弹起后的可视区：390×500（iOS 软键盘约占 344px，安全区保持 47/34 便于复现真机）。
    label: 'iPhone 键盘',
    param: 'iphone',
    context: {
      ...canonicalContext('iphone'),
      viewport: { width: 390, height: 500 },
    },
    safe: { top: 47, bottom: 34 },
  },
};

/**
 * 页面清单。
 *
 * - path/query 使用应用路由；动态 id 取自 dev-preview 夹具，保证无需后端也可复现；
 * - firstBlock 用于「NavBar 不遮首块」断言：必须是页面里真正的第一个内容块，
 *   不能选带顶部留白的容器，否则会漏判；
 * - scrollMode=window 用于工作台：主内容不在 `.screen` 里；
 * - allStops 强制 000/050/100 三段截图：沉浸页或短页面没有滚动，三段相同，
 *   用来证明「没有隐藏的第二个滚动位移」；
 * - w3 由 scripts/scroll-audit-w3.mjs 消费：列表壳层槽位、批量操作条、沉浸 HUD。
 */
const PAGES = [
  { id: 'home', path: '/', firstBlock: '.home-head', scaffoldKind: 'tab' },
  { id: 'spaces', path: '/spaces', firstBlock: '.spaces-overview', scaffoldKind: 'tab' },
  { id: 'rooms', path: '/rooms', firstBlock: '.rooms-list > *', scaffoldKind: 'pushed', required: ['[data-testid^="room-row-"]'], allStops: true },
  {
    id: 'new-cabinet',
    path: '/new-cabinet',
    firstBlock: '.new-cabinet-body > *',
    scaffoldKind: 'pushed',
    required: [
      '[data-testid="new-cabinet-preview"]',
      '[data-testid="new-cabinet-structure"]',
      '[data-testid="new-cabinet-save"]',
    ],
    endFooter: {
      saveSelector: '[data-testid="new-cabinet-save"]',
      precedingSelectors: ['.new-cabinet-groups [data-field-group]', '[data-testid="new-cabinet-structure"]'],
      label: '柜子保存区',
    },
  },
  {
    id: 'cabinet',
    path: '/cabinets/cab-hall-shoe',
    firstBlock: null,
    settle: 1800,
    scaffoldKind: 'immersive',
    allStops: true,
    required: [
      '[data-testid="cabinet-scene"]',
      '[data-testid="cabinet-list-open"]',
      '[data-testid="cabinet-hud-doors"]',
      '[data-testid="cabinet-hud-drawer"]',
      '[data-testid="cabinet-hud-add"]',
      '[data-testid="cabinet-inbox-entry"]',
    ],
    w3: { kind: 'immersive', top: '.cabinet-topbar', bottom: '.cabinet-hud' },
  },
  {
    id: 'item',
    path: '/items/item-preview-camping',
    firstBlock: '.item-identity',
    settle: 1200,
    scaffoldKind: 'pushed',
    required: [
      '[data-testid="item-title"]',
      '[data-testid="item-photo-gallery"]',
      '[data-testid="item-model-panel"]',
      '[data-testid="item-status"]',
      '[data-testid="item-history-section"]',
      '[data-testid="item-location-card"]',
      '[data-testid="item-more"]',
    ],
    endAction: { selector: '.item-actions', label: '物品操作区' },
  },
  { id: 'add', path: '/add', query: { stage: 'form' }, firstBlock: '.add-body > *', addForm: 'new', scaffoldKind: 'pushed' },
  {
    id: 'add-edit',
    path: '/add',
    query: { edit: 'item-preview-camping' },
    firstBlock: '.add-body > *',
    addForm: 'edit',
    settle: 1200,
    scaffoldKind: 'pushed',
  },
  { id: 'find', path: '/find', firstBlock: '.find-hero', scaffoldKind: 'tab' },
  {
    id: 'find-results',
    path: '/find',
    // 多词查询在 dev-preview 夹具里稳定命中 3 件物品，用于覆盖结果列表的分段滚动与末端可达。
    query: { q: '露营 护照 保温杯' },
    firstBlock: '.find-hero, .find-results',
    scaffoldKind: 'tab',
  },
  {
    id: 'scan',
    path: '/scan',
    firstBlock: null,
    settle: 1200,
    scaffoldKind: 'immersive',
    allStops: true,
    required: [
      '[data-testid="scan-screen"]',
      '[data-testid="scan-camera-video"]',
      '[data-testid="scan-camera-status"]',
      '[data-testid="scan-manual-open"]',
      '[data-testid="scan-manual-entry"]',
      '[data-testid="scan-privacy-note"]',
    ],
    w3: { kind: 'immersive', top: '.scan-top', bottom: '.scan-controls' },
  },
  {
    id: 'scan-product-dialog',
    path: '/scan',
    // 条码深链直接打开「条码商品」对话框：覆盖重绘条码、三列表格与底部 Sheet 的安全区。
    query: { barcode: '6901028089296' },
    firstBlock: null,
    settle: 1400,
    scaffoldKind: 'immersive',
    allStops: true,
    required: [
      '[data-testid="barcode-product-sheet"]',
      '[data-testid="barcode-product-name"]',
      '[data-testid="barcode-product-table"]',
      '[data-testid="barcode-product-primary"]',
    ],
    w3: { kind: 'immersive', top: '.scan-top', bottom: '[data-testid="barcode-product-table"]' },
  },
  {
    id: 'notifications',
    path: '/notifications',
    firstBlock: '.notify-body',
    scaffoldKind: 'pushed',
    required: [
      '[data-testid="notifications-screen"]',
      '[data-testid="notifications-list"]',
      '[data-testid="notifications-filter-all"]',
      '[data-testid="notifications-filter-unread"]',
      '[data-testid="notifications-mark-all"]',
      '[data-testid="notifications-reminders"]',
    ],
    w3: { kind: 'list', toolbar: '.screen__toolbar', screenTestId: 'notifications-screen' },
  },
  {
    id: 'inbox',
    path: '/inbox',
    firstBlock: '.item-lists-head',
    scaffoldKind: 'pushed',
    allStops: true,
    required: [
      '[data-testid="inbox-screen"]',
      '[data-testid="inbox-list"]',
      '[data-testid="inbox-select-mode"]',
      '[data-testid^="inbox-row-"]',
    ],
    w3: {
      kind: 'list',
      screenTestId: 'inbox-screen',
      batch: { selectPrefix: 'inbox-select-', bar: 'inbox-selection-bar', cancel: 'inbox-selection-cancel' },
    },
  },
  {
    id: 'trash',
    path: '/trash',
    firstBlock: '.item-lists-head',
    scaffoldKind: 'pushed',
    allStops: true,
    required: [
      '[data-testid="trash-screen"]',
      '[data-testid="trash-list"]',
      '[data-testid="trash-tab-items"]',
      '[data-testid="trash-tab-cabinets"]',
      '[data-testid="trash-tab-containers"]',
      '[data-testid="trash-retention-note"]',
    ],
    w3: {
      kind: 'list',
      toolbar: '.screen__toolbar',
      screenTestId: 'trash-screen',
      batch: { selectPrefix: 'trash-select-', bar: 'trash-selection-bar', cancel: 'trash-selection-cancel' },
    },
  },
  {
    id: 'trash-cabinets',
    path: '/trash',
    // 柜子页签：PR2-04 的回收站柜子恢复入口；柜子只恢复、不提供彻底删除。
    query: { tab: 'cabinets' },
    firstBlock: '.item-lists-head',
    scaffoldKind: 'pushed',
    allStops: true,
    required: [
      '[data-testid="trash-cabinet-list"]',
      '[data-testid^="trash-cabinet-row-"]',
      '[data-testid^="trash-cabinet-restore-"]',
    ],
    w3: { kind: 'trash-cabinets' },
  },
  { id: 'import', path: '/import', firstBlock: '.model-studio-body > *', settle: 1200, scaffoldKind: 'pushed', allStops: true, required: ['[data-testid="model-studio"]', '[data-testid="model-name"]', '[data-testid="model-reference"]', '[data-testid="model-generate-submit"]'] },
  {
    id: 'import-source',
    path: '/import',
    // 扫码来源上下文：验证来源条在脚手架内仍渲染，且不改变工作室结构。
    query: { from: 'scan', name: '山力士露营头灯', category: '户外 / 照明', barcode: '6901028089296' },
    firstBlock: '.model-studio-body > *',
    settle: 1200,
    scaffoldKind: 'pushed',
    allStops: true,
    required: ['[data-testid="import-source"]', '[data-testid="model-studio"]', '[data-testid="model-generate-submit"]'],
  },
  {
    id: 'admin',
    path: '/admin',
    firstBlock: '[data-testid="admin-view-overview"]',
    lastBlock: '[data-testid^="admin-view-"]',
    workspace: true,
    allStops: true,
    settle: 1600,
    // 管理台是桌面键鼠专属（<1024 展示桌面提示），滚动审查只跑 PC 档。
    devices: ['pc'],
    required: [
      '[data-testid="admin-console"]',
      '[data-testid="admin-header"]',
      '[data-testid="admin-breadcrumb"]',
      '[data-testid="admin-statusbar"]',
      '[data-scroll-root]',
    ],
  },
  { id: 'family', path: '/family', firstBlock: '.page-head', scaffoldKind: 'tab' },
  {
    id: 'family-settings',
    path: '/family/settings',
    query: { tab: 'basic' },
    firstBlock: '.settings-layout',
    scaffoldKind: 'pushed',
    settle: 900,
    allStops: true,
    required: [
      '[data-testid="family-settings-screen"]',
      '[data-testid="family-settings-tabs"]',
      '[data-testid="settings-panel-basic"]',
      '[data-testid="settings-tab-basic"]',
    ],
  },
  {
    id: 'account',
    path: '/account',
    firstBlock: '[data-testid="account-identity"]',
    scaffoldKind: 'pushed',
    settle: 900,
    allStops: true,
    required: [
      '[data-testid="account-screen"]',
      '[data-testid="account-identity"]',
      '[data-testid="account-password"]',
      '[data-testid="account-passkeys"]',
      '[data-testid="account-sessions"]',
      '[data-testid="account-recovery"]',
    ],
  },
  {
    id: 'models',
    path: '/models',
    firstBlock: '.clay-lib-body',
    scaffoldKind: 'pushed',
    settle: 1200,
    allStops: true,
    required: [
      '[data-testid="models-screen"]',
      '[data-testid="clay-library-tab-models"]',
      '[data-testid="clay-library-tab-jobs"]',
    ],
  },
  {
    id: 'onboarding',
    path: '/onboarding',
    // 开发预览默认带家庭会话，登录页会立即重定向；用 `navigator.onLine=false` 复现
    // 「冷启动无缓存会话」的离线态，让认证页在 dev 下也能被真实布局审查覆盖。
    authPreview: 'signed-out',
    firstBlock: '.onboarding__top',
    scaffoldKind: 'auth',
    settle: 1200,
    allStops: true,
    required: [
      '[data-testid="onboarding-screen"]',
      '#auth-login-id',
      '#auth-password',
      '[data-testid="auth-submit"]',
    ],
    keyboard: true,
    w4: { kind: 'auth', keyboard: true, screenshot: true },
  },
  {
    id: 'join-invalid',
    // dev-preview 未实现邀请预校验端口：该状态覆盖「错误/不可用」分支的认证布局。
    path: '/join/preview-token',
    firstBlock: '.onboarding__top',
    scaffoldKind: 'auth',
    settle: 1200,
    allStops: true,
    pageState: 'join-invalid',
    required: ['[data-testid="join-screen"]', '[data-testid="join-invalid"]'],
    keyboard: true,
    w4: { kind: 'auth' },
  },
  {
    id: 'install',
    path: '/install',
    firstBlock: '.install-phone',
    scaffoldKind: 'pushed',
    settle: 900,
    allStops: true,
    required: [
      '[data-testid="install-screen"]',
      '[data-testid="install-cta"]',
      '.install-steps',
      '.install-note',
    ],
    keyboard: true,
    w4: { kind: 'install' },
  },
  {
    id: 'install-installed',
    path: '/install',
    // 已安装态：通过 navigator.standalone 信号进入，验证引导步骤被确认面板替换。
    installed: true,
    firstBlock: '[data-testid="install-installed"]',
    scaffoldKind: 'pushed',
    settle: 900,
    allStops: true,
    required: ['[data-testid="install-installed"]', '[data-testid="install-cta"]'],
    w4: { kind: 'install', screenshot: true },
  },
];

/** 某一页在某一设备下的完整审查。 */
async function auditPage({ browser, baseUrl, checker, spec, deviceKey }) {
  const profile = DEVICES[deviceKey];
  const prefix = `${deviceKey}/${spec.id}`;
  const { context, page } = await openPage(browser, checker, {
    label: prefix,
    ...profile.context,
    ...(spec.ignoreConsolePatterns ? { ignoreConsolePatterns: spec.ignoreConsolePatterns } : {}),
  });
  const findings = [];
  try {
    // 认证态预置：dev 预览默认注入家庭会话，登录页会直接跳首页。
    // 关掉 navigator.onLine 让会话 Provider 走「离线且无缓存会话」分支，页面保持在 /onboarding。
    if (spec.authPreview === 'signed-out') {
      await context.addInitScript(() => {
        try {
          Object.defineProperty(window.navigator, 'onLine', {
            configurable: true,
            get: () => false,
          });
        } catch {
          // 浏览器不允许覆盖时保持默认在线态；页面断言会显式失败而不是静默跳过。
        }
      });
    }
    // 已安装态：iOS 的 navigator.standalone 是 resolveInstalledDisplay 的稳定信号。
    if (spec.installed) {
      await context.addInitScript(() => {
        try {
          Object.defineProperty(window.navigator, 'standalone', {
            configurable: true,
            get: () => true,
          });
        } catch {
          // 同上：无法注入时由页面内容断言捕获。
        }
      });
    }
    await gotoApp(page, baseUrl, {
      path: spec.path,
      query: spec.query ?? {},
      device: profile.param,
    });
    await waitForPage(page, spec);
    // 证据截图可隐藏开发浮层（设备切换器/性能 HUD）；它们不属于应用 UI。
    if (process.env.SCROLL_AUDIT_HIDE_DEV === '1') {
      await page.addStyleTag({
        content: '.device-switch, .perf-hud, .stage__caption { display: none !important; }',
      });
    }

    const pathname = await page.evaluate(() => location.pathname);
    if (spec.allowRedirect && pathname !== spec.path) {
      checker.skip(
        `${prefix}：页面可直接审查`,
        `预览会话已登录，访问 ${spec.path} 被重定向到 ${pathname}；未登录态需在 preview/真实后端验证`,
      );
      return findings;
    }
    checker.check(`${prefix}：路由正确（${spec.path}）`, pathname === spec.path, pathname);

    const scroller = await prepareScroller(page, spec);
    if (scroller.max > 4) {
      checker.check(
        `${prefix}：存在主滚动容器（${scroller.selector ?? 'window'}，可滚动 ${scroller.max}px）`,
        true,
      );
    } else {
      checker.skip(`${prefix}：页面可滚动`, `内容未超过视口（${scroller.selector ?? 'window'}，max=${scroller.max}）`);
    }

    // 新壳层页面追加 L2 运行时断言（旧页面尚无 data-scaffold，自动跳过）。
    const scaffoldFindings = await auditScaffold({
      checker,
      prefix,
      page,
      spec,
      safe: profile.safe,
    });
    findings.push(...scaffoldFindings);
    findings.push(
      ...(await auditRequiredSelectors({
        checker,
        prefix,
        page,
        selectors: spec.required ?? [],
      })),
    );
    findings.push(
      ...(await auditAbsentSelectors({
        checker,
        prefix,
        page,
        selectors: spec.requiredAbsent ?? [],
      })),
    );

    // 安全区证据：无刘海 WebKit 中 env() 恒为 0，只有注入 --safe-* 才能截到真机预留。
    if (spec.scaffoldKind && (profile.safe.top > 0 || profile.safe.bottom > 0)) {
      await injectSafeArea(page, profile.safe);
      // 3D canvas 在样式变量变更后需要下一帧重绘；WebKit 合成偶尔会截到旧画面。
      await page.waitForTimeout(320);
      await page.screenshot({
        path: path.join(SHOT_DIR, `${spec.id}-${deviceKey}-safe.png`),
        fullPage: false,
      });
      await clearSafeArea(page);
      await page.waitForTimeout(80);
    }

    const stops = scroller.max > 4 || spec.allStops ? STOPS : [STOPS[0]];
    for (const stop of stops) {
      await setScroll(page, scroller, stop.ratio);
      const metrics = await measure(page, spec, scroller);
      await page.screenshot({
        path: path.join(SHOT_DIR, `${spec.id}-${deviceKey}-${stop.label}.png`),
        fullPage: false,
      });
      const stopFindings = await auditScrollState({ checker, prefix, metrics, stop, scroller, spec });
      findings.push(...stopFindings.map((entry) => ({ stop: stop.label, ...entry })));
      if (spec.addForm && stop.ratio === 0) {
        const addFindings = await auditAddForm({ checker, prefix, metrics, scroller, page, spec });
        findings.push(...addFindings.map((entry) => ({ stop: stop.label, ...entry })));
      }
    }

    // 回顶后再做交互式专项，避免把上一段的滚动位置带进批量操作 / 末端断言。
    // 专项断言在安全区注入下执行：列表工具栏、批量操作条、沉浸 HUD 都要在 47/34 下正确。
    await setScroll(page, scroller, 0);
    if (spec.w3) {
      await injectSafeArea(page, profile.safe);
      await page.waitForTimeout(120);
      try {
        findings.push(
          ...(await auditW3Page({
            checker,
            prefix,
            page,
            spec,
            safe: profile.safe,
          })),
        );
      } finally {
        await clearSafeArea(page);
        await page.waitForTimeout(80);
      }
    }

    // 认证/安装页的语义断言（零导航表面、宽屏限宽、键盘态可达、固定操作行）。
    if (spec.w4) {
      await setScroll(page, scroller, 0);
      const keyboardMode = deviceKey === 'iphone-keyboard';
      const shotPath = spec.w4.screenshot && keyboardMode
        ? path.join(SHOT_DIR, `${spec.id}-${deviceKey}-form.png`)
        : null;
      findings.push(
        ...(await auditW4Page({
          checker,
          prefix,
          page,
          spec,
          safe: profile.safe,
          shotPath,
          keyboardMode,
        })),
      );
    }

    // 管理台壳层（独立入口路由、唯一滚动根、固定标题行/状态栏、14 视图、浮层定位）。
    if (spec.workspace) {
      findings.push(
        ...(await auditWorkspace({
          checker,
          prefix: `${prefix}/${deviceKey}`,
          page,
          spec,
          safe: profile.safe,
          deviceKey,
          shotDir: SHOT_DIR,
        })),
      );
      await setScroll(page, scroller, 0);
    }

    if (spec.addForm) {
      await setScroll(page, scroller, 1);
      await auditMorePanelToggle({ checker, prefix, page });
    }

    if (spec.endFooter) {
      findings.push(
        ...(await auditEndFooter({ checker, prefix, page, ...spec.endFooter })),
      );
    }
    if (spec.endAction) {
      findings.push(
        ...(await auditEndAction({ checker, prefix, page, ...spec.endAction })),
      );
    }

    // 收尾：清除滚动标记，避免影响同 context 的后续页面。
    await page.evaluate(() => {
      document.querySelector('[data-scroll-audit="1"]')?.removeAttribute('data-scroll-audit');
      window.scrollTo(0, 0);
    });
    return findings;
  } finally {
    await context.close().catch(() => undefined);
  }
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode !== 'dev') {
    checker.skip(
      '全屏滚动 UI 审查',
      '仅 dev 预览模式可运行：preview 无后端会话，/add 等写页面会被会话门挡在登录页',
    );
    return;
  }

  // 只清理由本检查生成的截图；onboarding 截图来自 preview，不能在 dev 运行中被清掉。
  await mkdir(SHOT_DIR, { recursive: true });
  const pageFilter = (process.env.SCROLL_AUDIT_PAGES ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  const deviceFilter = (process.env.SCROLL_AUDIT_DEVICES ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  const specs = pageFilter.length > 0 ? PAGES.filter((spec) => pageFilter.includes(spec.id)) : PAGES;
  if (specs.length === 0) throw new Error(`SCROLL_AUDIT_PAGES 未匹配任何页面：${pageFilter.join(',')}`);
  if (pageFilter.length > 0) console.log(`[scroll-audit] 仅审查：${specs.map((spec) => spec.id).join(', ')}`);
  const deviceKeys = Object.keys(DEVICES).filter(
    (key) => deviceFilter.length === 0 || deviceFilter.includes(key),
  );
  if (deviceFilter.length > 0) console.log(`[scroll-audit] 仅设备档：${deviceKeys.join(', ')}`);
  if (deviceKeys.length === 0) throw new Error(`SCROLL_AUDIT_DEVICES 未匹配任何设备：${deviceFilter.join(',')}`);
  const prefixes = specs
    .filter((spec) => !spec.allowRedirect)
    .flatMap((spec) => deviceKeys.map((deviceKey) => `${spec.id}-${deviceKey}-`));
  const existing = await readdir(SHOT_DIR).catch(() => []);
  await Promise.all(
    existing
      .filter((name) => prefixes.some((prefix) => name.startsWith(prefix)))
      .map((name) => unlink(path.join(SHOT_DIR, name)).catch(() => undefined)),
  );

  const allFindings = [];
  for (const deviceKey of deviceKeys) {
    for (const spec of specs) {
      // 键盘档只审查明确标记的页面，避免用 500px 高度重复跑全部 18 页。
      if (deviceKey === 'iphone-keyboard' && !spec.keyboard) continue;
      // 平板档默认只跑声明了 devices 的页面（本轮为 /admin），避免全量页面重复三倍。
      if (deviceKey.startsWith('ipad') && !(spec.devices ?? []).includes(deviceKey)) continue;
      if (!deviceKey.startsWith('ipad') && spec.devices && !spec.devices.includes(deviceKey)) continue;
      console.log(`\n[scroll-audit] ${deviceKey} / ${spec.path}${spec.query ? `?${new URLSearchParams(spec.query)}` : ''}`);
      try {
        const findings = await auditPage({ browser, baseUrl, checker, spec, deviceKey });
        allFindings.push(...findings.map((entry) => ({ device: deviceKey, page: spec.id, ...entry })));
      } catch (error) {
        checker.check(`${deviceKey}/${spec.id}：页面审查未抛出异常`, false, error?.message ?? String(error));
      }
    }
  }

  if (pageFilter.length === 0) {
    const summaryPath = path.join(SHOT_DIR, 'findings.json');
    await writeFile(
      summaryPath,
      `${JSON.stringify({ generatedAt: new Date().toISOString(), findings: allFindings }, null, 2)}\n`,
      'utf8',
    );
    console.log(`\n[scroll-audit] 缺陷清单：${path.relative(REPO_ROOT, summaryPath).replace(/\\/gu, '/')}`);
  } else {
    console.log(
      `\n[scroll-audit] 局部运行（${specs.map((spec) => spec.id).join(', ')}）：保留完整 findings.json 不变`,
    );
  }
  console.log(`[scroll-audit] 截图目录：${path.relative(REPO_ROOT, SHOT_DIR).replace(/\\/gu, '/')}`);
}

/** 独立运行入口：注册前可直接执行；只用一个隔离浏览器，锁被占用时等待，不抢占。 */
async function runCli() {
  const [browserModule, configModule, harnessModule, serverModule] = await Promise.all([
    import('../../../apps/web/scripts/isolated-browser.mjs'),
    import('../config.mjs'),
    import('../harness.mjs'),
    import('../server.mjs'),
  ]);
  const { launchIsolatedBrowser } = browserModule;
  const baseUrl = configModule.resolveBaseUrl(process.env.GUIWEI_E2E_BASE_URL);
  const server = await serverModule.ensureAppServer({ baseUrl, mode: 'dev', autoStart: true });
  let browser = null;
  for (let attempt = 0; attempt < 12 && !browser; attempt += 1) {
    try {
      browser = await launchIsolatedBrowser();
    } catch (error) {
      if (!String(error?.message ?? error).includes('已有隔离浏览器')) throw error;
      console.warn('[scroll-audit] 隔离浏览器被占用，等待重试…');
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  if (!browser) throw new Error('等待隔离浏览器锁超时');
  const checker = harnessModule.createChecker(meta.name);
  let exitCode = 0;
  try {
    await run({ browser, baseUrl, mode: 'dev', checker });
    checker.report();
    if (checker.failures.length > 0) exitCode = 1;
  } finally {
    await browser.close().catch(() => undefined);
    await server.stop().catch(() => undefined);
  }
  process.exitCode = exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
