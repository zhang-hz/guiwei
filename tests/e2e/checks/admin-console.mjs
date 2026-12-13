/**
 * 管理台独立入口检查（`/admin`）：同一 SPA 内的管理台路由，设备壳之外、桌面键鼠专属。
 *
 * 覆盖（docs/architecture/implementation/admin-console.md §8 验收锚点）：
 * - 入口：`/admin` 渲染管理台、无设备壳、14 个侧栏导航项、标题/面包屑/状态栏、深链；
 * - 导航：14 视图逐一切换，视图根/路径/文档标题随之变化；
 * - 命令面板：按钮或 ⌘K/Ctrl+K 打开、过滤、Enter 执行、执行后关闭；`?`/工具栏打开快捷键帮助；
 * - 键盘：G 序列跳转、J/K 换行、Space 勾选（批量条）、Enter 打开 Inspector、Esc 逐层关闭；
 * - 列表：搜索输入→结果、筛选/排序/分页锚点、行选择、Inspector 打开与关闭、编辑对话框保存反馈；
 * - 批量：批量条 + 逐行结果；导出：任务创建与状态；导入：CSV 预检→预览→应用；
 * - 任务：列表与取消（终态/无取消入口时显式 SKIP）；成员用户管理（添加/改名/改密）与邀请折叠入口；
 * - 设置与密度、<1024 桌面提示、viewer 权限拒绝。
 *
 * 运行：`node tests/e2e/run.mjs --check admin-console`（dev 模式；preview 无后端会话时跳过）。
 * 约束：单浏览器串行；锚点以实现为准（`src/admin/**`、`src/components/desktop/**`），
 * 缺失锚点先报对应实现方，不在检查里放宽断言。
 * 产物：检查截图写 `tests/e2e/test-results/`；14 视图与关键交互的进度证据截图写
 * `docs/progress/shots/admin-console/`（按内容命名，供进度记录与视觉复核引用）。
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { REPO_ROOT } from '../config.mjs';
import {
  currentPathname,
  gotoApp,
  openPage,
  screenshot,
  waitForAppSettled,
  waitForPathname,
} from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';
import { runAdminViewFlows } from './admin-console-flows.mjs';

export const meta = {
  name: 'admin-console',
  title: '管理台独立入口：14 视图 / 命令面板 / 键盘 / 表格 / Inspector / 批量 / 导入导出 / 权限',
  heavy: false,
};

/** 进度证据截图目录（进度型文档允许保存截图；按内容命名，不按轮次/日期）。 */
const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/progress/shots/admin-console');

/** 保存一张管理台进度证据截图，并在日志打印仓库相对路径。 */
async function evidenceShot(page, name) {
  try {
    await mkdir(EVIDENCE_DIR, { recursive: true });
    const target = path.join(EVIDENCE_DIR, name);
    await page.screenshot({ path: target, fullPage: false });
    console.log(`[e2e] 管理台证据截图：${path.relative(REPO_ROOT, target).replace(/\\/gu, '/')}`);
  } catch (error) {
    // 证据截图写盘失败不阻断功能断言（CI 只读/磁盘受限时仍以点击/输入/结果断言为准）。
    console.warn(`[e2e] 管理台证据截图写入失败（${name}）：${error?.message ?? error}`);
  }
}

/** 14 个视图：id → 路径/侧栏标签/标题（与 `src/admin/app/route-model.ts` 一致）。 */
const VIEWS = [
  { id: 'overview', path: '/admin', label: '总览', title: '总览' },
  { id: 'items', path: '/admin/items', label: '物品', title: '物品' },
  { id: 'low-stock', path: '/admin/low-stock', label: '低库存', title: '低库存' },
  { id: 'cabinets', path: '/admin/cabinets', label: '柜子', title: '柜子' },
  { id: 'containers', path: '/admin/containers', label: '收纳盒', title: '收纳盒' },
  { id: 'catalog', path: '/admin/catalog', label: '商品目录', title: '商品目录' },
  { id: 'models', path: '/admin/models', label: '模型工作室', title: '模型工作室' },
  { id: 'exchange', path: '/admin/exchange', label: '导入导出', title: '导入导出' },
  { id: 'members', path: '/admin/members', label: '成员', title: '成员' },
  { id: 'jobs', path: '/admin/ops/jobs', label: '任务', title: '任务' },
  { id: 'audit', path: '/admin/ops/audit', label: '审计', title: '审计' },
  { id: 'ops-center', path: '/admin/ops/center', label: '运维中心', title: '运维中心' },
  { id: 'storage', path: '/admin/ops/storage', label: '存储', title: '存储' },
  { id: 'settings', path: '/admin/settings', label: '设置', title: '工作区设置' },
];

async function countOf(page, selector) {
  return page.locator(selector).count();
}

async function exists(page, selector) {
  return (await countOf(page, selector)) > 0;
}

/** 等待任一选择器出现；返回是否出现。 */
async function appears(page, selector, timeout = 20_000) {
  return page
    .waitForSelector(selector, { timeout })
    .then(() => true)
    .catch(() => false);
}

/** 打开管理台并等待壳层就绪；返回壳层信息。 */
async function openAdmin(page, baseUrl, { path = '/admin', query = {} } = {}) {
  await gotoApp(page, baseUrl, { path, device: 'desktop', extraQuery: query });
  await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
  await waitForAppSettled(page, 500);
  return page.evaluate(() => ({
    pathname: window.location.pathname,
    title: document.title,
    deviceShell: document.querySelectorAll('.app[data-device]').length,
    navCount: document.querySelectorAll('a[data-testid^="admin-nav-"]').length,
    view: document.querySelector('[data-testid="admin-console"]')?.getAttribute('data-view') ?? null,
  }));
}

/** 切换到指定视图（侧栏点击），并等待视图根节点。 */
async function openView(page, view) {
  await page.locator(`[data-testid="admin-nav-${view.id}"]`).click();
  await page.waitForSelector(`[data-testid="admin-view-${view.id}"]`, { timeout: 30_000 });
  await waitForAppSettled(page, 350);
}

/** 当前活动行 id（`admin-row-active` 标记在行内；无活动行返回 null）。 */
async function activeRowId(page) {
  return page.evaluate(() => {
    const marker = document.querySelector('[data-testid="admin-row-active"]');
    const row = marker?.closest('[data-row-id]') ?? null;
    return row?.getAttribute('data-row-id') ?? null;
  });
}

/** 打开指定路径并等待管理台壳层（用于页签/视图深链）。 */
async function gotoAdminPath(page, baseUrl, pathname, query = {}) {
  await gotoApp(page, baseUrl, { path: pathname, device: 'desktop', extraQuery: query });
  await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
  await waitForAppSettled(page, 500);
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    checker.skip(
      '管理台独立入口检查',
      'preview 生产构建无后端会话：/admin 被根会话门引导到登录页，本检查依赖 DEV 预览数据源。',
    );
    return;
  }

  const { context, page } = await openPage(browser, checker, {
    label: 'admin-console',
    ...canonicalContext('pc'),
  });

  try {
    // ---- 入口与壳层 ----
    const shell = await openAdmin(page, baseUrl);
    checker.check(
      '入口 /admin 渲染管理台壳层（同一 SPA、无设备壳）',
      shell.deviceShell === 0 && (await countOf(page, '[data-testid="admin-console"]')) === 1,
      JSON.stringify(shell),
    );
    checker.check('14 个侧栏导航项', shell.navCount === 14, `navCount=${shell.navCount}`);
    checker.check(
      '标题行与面包屑',
      (await countOf(page, '[data-testid="admin-header"]')) === 1 &&
        (await countOf(page, '[data-testid="admin-breadcrumb"]')) === 1 &&
        (await countOf(page, '[data-testid="admin-view-title"]')) === 1,
    );
    checker.check(
      '底部状态栏与计数',
      (await countOf(page, '[data-testid="admin-statusbar"]')) === 1 &&
        (await countOf(page, '[data-testid="admin-status-count"]')) === 1,
    );
    checker.check('文档标题为「管理台 · … · 归位」', shell.title.startsWith('管理台 ·') && shell.title.endsWith('· 归位'), shell.title);
    checker.check('入口 URL 保持 /admin', shell.pathname === '/admin', shell.pathname);
    await mkdir(EVIDENCE_DIR, { recursive: true });

    // 密度切换：头部三档 Segmented，写入 html[data-admin-density] 与 localStorage guiwei-admin。
    checker.check('头部提供密度切换 admin-density', (await countOf(page, '[data-testid="admin-density"]')) === 1);
    if (await exists(page, '[data-testid="admin-density"]')) {
      const densityBlock = page.locator('[data-testid="admin-density"]');
      // 密度三档复用共享 Segmented（role=tab），不是 button。
      await densityBlock.getByRole('tab', { name: '紧凑' }).click();
      await waitForAppSettled(page, 300);
      const densityState = await page.evaluate(() => ({
        attr: document.documentElement.getAttribute('data-admin-density'),
        stored: window.localStorage.getItem('guiwei-admin'),
      }));
      checker.check(
        '密度切换生效（html[data-admin-density]=compact）',
        densityState.attr === 'compact' && (densityState.stored ?? '').includes('"compact"'),
        `attr=${String(densityState.attr)} stored=${String(densityState.stored).slice(0, 80)}`,
      );
      // 恢复标准密度，避免后续表格行高断言受紧凑档影响。
      await densityBlock.getByRole('tab', { name: '标准' }).click();
      await waitForAppSettled(page, 200);
    }
    await screenshot(page, 'admin-console-overview-pc.png');

    // ---- 14 视图导航 ----
    const viewFailures = [];
    for (const view of VIEWS) {
      await openView(page, view);
      const info = await page.evaluate(() => ({
        pathname: window.location.pathname,
        view: document.querySelector('[data-testid="admin-console"]')?.getAttribute('data-view') ?? null,
        title: document.title,
        viewTitle:
          document.querySelector('[data-testid="admin-view-title"]')?.textContent?.trim() ?? '',
      }));
      if (info.pathname !== view.path) viewFailures.push(`${view.id} path=${info.pathname}`);
      if (info.view !== view.id) viewFailures.push(`${view.id} data-view=${info.view}`);
      if (!info.title.startsWith('管理台 ·')) viewFailures.push(`${view.id} title=${info.title}`);
      if (info.viewTitle !== view.title) viewFailures.push(`${view.id} 标题=${info.viewTitle}`);
      // 14 视图关键态证据截图（等待异步查询填充后再截）。
      await waitForAppSettled(page, 600);
      await evidenceShot(page, `${view.id}-pc.png`);
    }
    checker.check(
      '14 视图逐一切换：路径/data-view/文档标题/标题行一致',
      viewFailures.length === 0,
      viewFailures.slice(0, 5).join(' | '),
    );

    // 深链直达：/admin/items 刷新仍进入物品视图。
    await gotoAdminPath(page, baseUrl, '/admin/items');
    const deepLink = await page.evaluate(() => ({
      pathname: window.location.pathname,
      view: document.querySelector('[data-testid="admin-console"]')?.getAttribute('data-view') ?? null,
    }));
    checker.check(
      '深链 /admin/items 直接进入物品视图',
      deepLink.pathname === '/admin/items' && deepLink.view === 'items',
      `${deepLink.pathname} view=${String(deepLink.view)}`,
    );

    // 离开管理台：侧栏「返回客户端」同一 SPA 导航到 /，并恢复设备壳（桌面档）。
    await page.locator('[data-testid="admin-back-to-client"]').click();
    const backToClient = await appears(page, '.app[data-device]', 15_000);
    checker.check(
      '「返回客户端」回到 / 并渲染设备壳',
      backToClient && (await currentPathname(page)) === '/' && (await page.locator('.app[data-device="desktop"]').count()) === 1,
      await currentPathname(page),
    );
    await gotoAdminPath(page, baseUrl, '/admin');

    // ---- 命令面板 ----
    await gotoAdminPath(page, baseUrl, '/admin');
    let paletteOpened = false;
    if (await exists(page, '[data-testid="admin-command-open"]')) {
      await page.locator('[data-testid="admin-command-open"]').click();
      paletteOpened = await appears(page, '[data-testid="admin-command-palette"]', 10_000);
    }
    if (!paletteOpened) {
      await page.keyboard.press('Control+k');
      paletteOpened = await appears(page, '[data-testid="admin-command-palette"]', 10_000);
    }
    checker.check('命令面板可打开（按钮或 ⌘K/Ctrl+K）', paletteOpened);
    if (paletteOpened) {
      await page.locator('[data-testid="admin-command-input"]').fill('物品');
      await waitForAppSettled(page, 250);
      await evidenceShot(page, 'command-palette-pc.png');
      const commandCount = await countOf(page, '[data-testid="admin-command-item"]');
      checker.check('命令面板按输入过滤出可执行命令', commandCount >= 1, `commands=${commandCount}`);
      if (commandCount >= 1) {
        await page.locator('[data-testid="admin-command-item"]').first().click();
        await page.waitForSelector('[data-testid="admin-view-items"]', { timeout: 20_000 });
        checker.check('命令面板执行后进入物品视图', true);
        checker.check(
          '执行后命令面板关闭',
          (await countOf(page, '[data-testid="admin-command-palette"]')) === 0,
        );
        await waitForPathname(page, '/admin/items').catch(() => undefined);
        await waitForAppSettled(page, 500);
        await evidenceShot(page, 'command-palette-executed-items-pc.png');
      }
    }

    // ---- G 序列 ----
    await page.keyboard.press('g');
    await page.keyboard.press('i');
    checker.check('G I 序列跳转到物品视图', await appears(page, '[data-testid="admin-view-items"]', 15_000));
    await page.keyboard.press('g');
    await page.keyboard.press('o');
    checker.check('G O 序列回到总览', await appears(page, '[data-testid="admin-view-overview"]', 15_000));

    // ---- `?` / 工具栏快捷键帮助 ----
    const helpOpened = await (async () => {
      const helpButton = page.locator('[data-testid="admin-toolbar-help"]');
      if ((await helpButton.count()) === 1) {
        await helpButton.click();
      } else {
        await page.keyboard.press('?');
      }
      return appears(page, '[data-testid="admin-shortcuts"]', 10_000);
    })();
    checker.check('「?」/工具栏打开快捷键帮助', helpOpened);
    if (helpOpened) {
      await page.keyboard.press('Escape');
      checker.check(
        'Esc 关闭快捷键帮助',
        (await countOf(page, '[data-testid="admin-help"]')) === 0,
      );
    }

    // ---- 物品表：搜索、筛选/排序/分页、行键盘、Inspector、批量、编辑保存 ----
    await gotoAdminPath(page, baseUrl, '/admin/items');
    const tableReady = await appears(page, '[data-testid="admin-table"]', 25_000);
    checker.check('物品表格渲染 admin-table', tableReady);
    const rowCount = await countOf(page, '[data-testid^="admin-row-"]');
    checker.check('物品表格有数据行', rowCount >= 1, `rows=${rowCount}`);

    // 搜索输入 → 结果刷新（URL q 或行数变化）。
    const search = page.locator('[data-testid="admin-filter-search"]');
    checker.check('工具栏搜索框存在', (await search.count()) === 1);
    if ((await search.count()) === 1) {
      const before = await countOf(page, '[data-testid^="admin-row-"]');
      await search.fill('露营');
      await page.keyboard.press('Enter');
      await waitForAppSettled(page, 900);
      const after = await countOf(page, '[data-testid^="admin-row-"]');
      const searchInUrl = await page.evaluate(() => new URLSearchParams(window.location.search).has('q'));
      checker.check(
        '搜索输入后结果刷新（URL q 或行数变化）',
        searchInUrl || after !== before,
        `before=${before} after=${after} q=${String(searchInUrl)}`,
      );
      await page.locator('[data-testid="admin-filter-search"]').fill('');
      await page.locator('[data-testid="admin-filter-search"]').press('Enter');
      await waitForAppSettled(page, 700);
    }

    checker.check(
      '筛选控件与排序锚点存在',
      (await exists(page, '[data-testid="admin-filter-filter"]')) &&
        (await exists(page, '[data-testid="admin-sort"]')),
    );

    // 单页数据（DEV 初始 4 条、limit 最小 25）时：上/下一页均禁用、分页计数可见。
    // 真实游标翻页在导入造数后单独验证（见「服务端游标翻页」段）。
    checker.check(
      '单页数据：上/下一页按钮禁用、分页计数可见',
      (await page.locator('[data-testid="admin-pager-next"]').isDisabled()) &&
        (await page.locator('[data-testid="admin-pager-prev"]').isDisabled()) &&
        (await page.locator('[data-testid="admin-pager-info"]').innerText()).length > 0,
    );

    // 行键盘：点击首行 → J 活动行；Space 勾选出现批量条；Esc 清除；Enter 打开 Inspector。
    await page.locator('[data-testid^="admin-row-"]').first().click();
    const focusedActive = await appears(page, '[data-testid="admin-row-active"]', 10_000);
    checker.check('行单击后出现活动行标记 admin-row-active', focusedActive);
    // 等行控制器同步到壳层键盘分发：点击后壳层要重新读取最新行状态再按 J。
    await waitForAppSettled(page, 400);
    const activeBefore = await activeRowId(page);
    await page.keyboard.press('j');
    await waitForAppSettled(page, 400);
    const firstActive = await activeRowId(page);
    checker.check(
      'J 移动活动行（admin-row-active 切到下一行）',
      firstActive !== null && firstActive !== activeBefore,
      `before=${String(activeBefore)} after=${String(firstActive)}`,
    );
    await page.keyboard.press(' ');
    const bulkBar = await appears(page, '[data-testid="admin-bulk-bar"]', 10_000);
    checker.check('Space 勾选后出现批量条 admin-bulk-bar', bulkBar);
    await page.keyboard.press('Escape');
    checker.check('Esc 逐层关闭：清除批量条', (await countOf(page, '[data-testid="admin-bulk-bar"]')) === 0);
    await page.keyboard.press('Enter');
    const inspectorOpened = await appears(page, '[data-testid="admin-inspector"]', 15_000);
    checker.check('Enter 打开 Inspector', inspectorOpened);
    if (inspectorOpened) {
      checker.check(
        'Inspector 关闭按钮存在',
        (await countOf(page, '[data-testid="admin-inspector-close"]')) === 1,
      );
      await waitForAppSettled(page, 500);
      await evidenceShot(page, 'items-inspector-pc.png');
      await page.locator('[data-testid="admin-inspector-close"]').click();
      checker.check('关闭 Inspector', (await countOf(page, '[data-testid="admin-inspector"]')) === 0);
    }

    // 批量逐行结果：勾选行 → 批量移入待归位。
    await page
      .locator('[data-testid^="admin-select-"]:not([data-testid="admin-select-all"])')
      .first()
      .check();
    await waitForAppSettled(page, 250);
    if (await exists(page, '[data-testid="admin-bulk-bar"]')) {
      await page.locator('[data-testid="admin-bulk-inbox"]').click();
      const resultShown = await appears(page, '[data-testid="admin-bulk-result"]', 20_000);
      checker.check('批量操作后展示逐行结果 admin-bulk-result', resultShown);
      if (resultShown) {
        checker.check(
          '批量逐行结果条目存在',
          (await countOf(page, '[data-testid^="admin-bulk-result-row-"]')) >= 1,
        );
      }
      await page.keyboard.press('Escape');
    } else {
      checker.check('表格行选择出现批量条', false, 'admin-bulk-bar missing');
    }

    // 编辑对话框：双击行 → 编辑对话框 → 修改名称 → 保存 → 行内反馈。
    await page.locator('[data-testid^="admin-row-"]').first().dblclick();
    const dialogOpened = await appears(page, '[data-testid="admin-item-editor"]', 20_000);
    checker.check('双击行打开编辑对话框 admin-item-editor', dialogOpened);
    if (dialogOpened) {
      await page.locator('[data-testid="admin-item-editor-name"]').fill(`E2E 管理台编辑 ${Date.now()}`);
      await waitForAppSettled(page, 300);
      await evidenceShot(page, 'item-editor-dialog-pc.png');
      await page.locator('[data-testid="admin-dialog-submit"]').click();
      const saved = await appears(page, '[data-testid="admin-feedback"]', 20_000);
      checker.check('编辑保存后展示行内反馈 admin-feedback', saved);
      checker.check('保存后编辑对话框关闭', (await countOf(page, '[data-testid="admin-item-editor"]')) === 0);
    }

    // 导出（完成/下载）、导入、任务取消、资源视图与新建物品等功能链路见 §视图功能链路。
    // ---- 导入：CSV 预检 → 预览 → 应用 ----
    await gotoAdminPath(page, baseUrl, '/admin/exchange', { tab: 'import' });
    const importFile = page.locator('[data-testid="admin-import-file-input"]');
    checker.check('导入 CSV 文件选择入口存在', (await importFile.count()) === 1);
    if ((await importFile.count()) === 1) {
      const csvFixture = 'name,quantity,unit\nE2E 管理台导入物品,2,件\n';
      await importFile.setInputFiles({
        name: 'admin-console-e2e.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csvFixture, 'utf8'),
      });
      const localOk = await appears(page, '[data-testid="admin-import-local-file"]', 15_000);
      checker.check('导入本地 CSV 预检结果渲染', localOk);
      const localErrors = await countOf(page, '[data-testid="admin-import-local-errors"]');
      if (localOk && localErrors === 0) {
        await page.locator('[data-testid="admin-import-preview"]').click();
        const previewShown = await appears(page, '[data-testid="admin-import-preview-result"]', 20_000);
        checker.check('导入服务端预览结果渲染', previewShown);
        if (previewShown && (await exists(page, '[data-testid="admin-import-apply"]'))) {
          await page.locator('[data-testid="admin-import-apply"]').click();
          checker.check(
            '导入应用结果逐行渲染',
            await appears(page, '[data-testid="admin-import-result"]', 20_000),
          );
        }
      } else {
        checker.skip(
          '导入预览→应用',
          `本地 CSV 预检存在字段错误（${localErrors} 条），按契约阻断预览；修正夹具后可复跑`,
        );
      }
    }

    // ---- 服务端游标翻页（真实翻页：同一 SPA 会话内导入造数到 > 25 条，limit=25 触发 hasMore）----
    {
      const firstRowId = () =>
        page.evaluate(() => document.querySelector('[data-row-id]')?.getAttribute('data-row-id') ?? null);
      const importTabReady = await exists(page, '[data-testid="admin-import-file-input"]');
      checker.check('分页造数：导入页签可用', importTabReady);
      if (importTabReady) {
        // DEV 预览每次 apply 会按 contentHash 创建 2 条物品；循环 11 次超过 limit 下限 25。
        for (let index = 0; index < 11; index += 1) {
          const csv = `name,quantity,unit\nE2E 分页物品 ${Date.now()}-${index},1,件\n`;
          await page.locator('[data-testid="admin-import-file-input"]').setInputFiles({
            name: `paging-${index}.csv`,
            mimeType: 'text/csv',
            buffer: Buffer.from(csv, 'utf8'),
          });
          const localOk = await appears(page, '[data-testid="admin-import-local-file"]', 10_000);
          if (!localOk) break;
          await page.locator('[data-testid="admin-import-preview"]').click();
          const previewShown = await appears(page, '[data-testid="admin-import-preview-result"]', 15_000);
          if (!previewShown) break;
          await page.locator('[data-testid="admin-import-apply"]').click();
          const applied = await appears(page, '[data-testid="admin-import-result"]', 15_000);
          if (!applied) break;
          if (await exists(page, '[data-testid="admin-import-clear"]')) {
            await page.locator('[data-testid="admin-import-clear"]').click();
            await waitForAppSettled(page, 150);
          }
        }
        // 同一 SPA 会话切回物品视图（不刷新页面，DEV 预览数据仍在内存）。
        await page.locator('[data-testid="admin-nav-items"]').click();
        await page.waitForSelector('[data-testid="admin-table"]', { timeout: 25_000 });
        await waitForAppSettled(page, 700);
        const limitSelect = page.locator('[data-testid="admin-filter-limit"]');
        if ((await limitSelect.count()) === 1) {
          await limitSelect.selectOption('25');
          await waitForAppSettled(page, 800);
        }
        const rowCount = await countOf(page, '[data-testid^="admin-row-"]');
        const nextEnabled = await page.locator('[data-testid="admin-pager-next"]').isEnabled();
        checker.check(
          '分页造数后存在下一页（rows=26、limit=25）',
          rowCount === 25 && nextEnabled,
          `rows=${rowCount} nextEnabled=${String(nextEnabled)}`,
        );
        if (rowCount === 25 && nextEnabled) {
          const page1FirstRow = await firstRowId();
          const page1Params = await page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
          await page.locator('[data-testid="admin-pager-next"]').click();
          await waitForAppSettled(page, 900);
          const page2FirstRow = await firstRowId();
          const page2Params = await page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
          checker.check(
            '点击下一页：URL 写入 cursor 且首行变化',
            Boolean(page2Params.cursor) && page2Params.cursor !== page1Params.cursor && page2FirstRow !== page1FirstRow,
            `cursor=${String(page2Params.cursor)} row=${String(page2FirstRow)}`,
          );
          checker.check('第二页：上一页按钮可用', await page.locator('[data-testid="admin-pager-prev"]').isEnabled());
          await page.locator('[data-testid="admin-pager-prev"]').click();
          await waitForAppSettled(page, 900);
          const backParams = await page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
          const backFirstRow = await firstRowId();
          checker.check(
            '点击上一页：清除 cursor 且回到第一页行集合',
            !backParams.cursor && backFirstRow === page1FirstRow,
            `cursor=${String(backParams.cursor)} row=${String(backFirstRow)}`,
          );
        }
      }
    }

    // ---- 任务：列表与取消（结果驱动：等待行状态徽标变为「已取消」）----
    await gotoAdminPath(page, baseUrl, '/admin/ops/jobs');
    await page.waitForSelector('[data-testid="admin-view-jobs"]', { timeout: 30_000 });
    checker.check(
      '任务视图渲染表格与能力边界说明',
      (await appears(page, '[data-testid="admin-table"]', 20_000)) &&
        (await exists(page, '[data-testid="admin-job-retry-note"]')),
    );
    const jobRows = await countOf(page, '[data-testid^="admin-job-row-"]');
    checker.check('任务视图有任务行', jobRows >= 1, `rows=${jobRows}`);
    if (jobRows >= 1) {
      // 选一个 queued/running 的任务（DEV 夹具第一条为 running），打开详情后取消。
      const cancelableJobId = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('[data-testid^="admin-job-row-"]')];
        for (const row of rows) {
          const testId = row.getAttribute('data-testid') ?? '';
          const id = testId.replace(/^admin-job-row-/u, '');
          const status = document.querySelector(`[data-testid="admin-job-status-${id}"]`)?.textContent ?? '';
          if (status.includes('进行中') || status.includes('排队中')) return id;
        }
        return null;
      });
      checker.check('任务视图存在可取消任务（queued/running）', cancelableJobId !== null, String(cancelableJobId));
      if (cancelableJobId) {
        await page.locator(`[data-testid="admin-job-row-${cancelableJobId}"]`).click();
        const detailOpened = await appears(page, '[data-testid="admin-inspector"]', 15_000);
        checker.check('任务行打开详情 Inspector', detailOpened);
        const cancel = page.locator(`[data-testid="admin-job-cancel-${cancelableJobId}"]`);
        checker.check(
          '可取消任务提供取消按钮',
          (await cancel.count()) === 1 && (await cancel.isEnabled()),
        );
        if (detailOpened && (await cancel.count()) === 1 && (await cancel.isEnabled())) {
          await cancel.click();
          const confirm = page.locator(`[data-testid="admin-job-cancel-${cancelableJobId}-confirm"]`);
          if (await appears(page, `[data-testid="admin-job-cancel-${cancelableJobId}-confirm"]`, 5_000)) {
            await confirm.click();
          }
          // 结果驱动：取消成功后行状态徽标应变为「已取消」（DEV 预览 cancel 会落到 canceled）。
          const canceled = await page
            .waitForFunction(
              (jobId) => {
                const badge = document.querySelector(`[data-testid="admin-job-status-${jobId}"]`);
                return (badge?.textContent ?? '').includes('已取消');
              },
              cancelableJobId,
              { timeout: 20_000 },
            )
            .then(() => true)
            .catch(() => false);
          checker.check('任务取消后行状态徽标变为「已取消」', canceled);
        }
      }
      await page.keyboard.press('Escape');
    }

    // ---- 视图功能链路（点击→输入→看到结果，见 admin-console-flows.mjs）----
    await runAdminViewFlows({ page, baseUrl, checker });

    // ---- 设置：偏好分区渲染 ----
    await gotoAdminPath(page, baseUrl, '/admin/settings');
    await page.waitForSelector('[data-testid="admin-view-settings"]', { timeout: 30_000 });
    checker.check(
      '设置视图渲染密度/外观/版本分区',
      (await exists(page, '[data-testid="admin-settings-density"]')) &&
        (await exists(page, '[data-testid="admin-settings-appearance"]')) &&
        (await exists(page, '[data-testid="admin-settings-version"]')),
    );

    // ---- 细指针窄窗口（PC 缩放 200% ≈720 CSS）：不整页阻断，表格容器内横滚 ----
    const narrow = await openPage(browser, checker, {
      label: 'admin-console-narrow',
      viewport: { width: 720, height: 450 },
      deviceScaleFactor: 2,
      isMobile: false,
      hasTouch: false,
      reducedMotion: 'reduce',
    });
    try {
      await gotoApp(narrow.page, baseUrl, { path: '/admin/members' });
      await narrow.page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
      const hintVisible = await narrow.page
        .locator('[data-testid="admin-desktop-required"]')
        .isVisible()
        .catch(() => false);
      const layout = await narrow.page.evaluate(() => {
        const doc = document.documentElement;
        const heads = [...document.querySelectorAll('[role="columnheader"][data-col]')]
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => (el.textContent ?? '').trim());
        const real = document.querySelector('[role="columnheader"][data-col="actions"]');
        const overlay = document.querySelector('[data-col="actions"][aria-hidden="true"]');
        const visibleActionHeads = [...document.querySelectorAll('[data-col="actions"]')].filter((el) => {
          if (el.getClientRects().length === 0) return false;
          const style = getComputedStyle(el);
          return style.visibility !== 'hidden' && style.display !== 'none';
        }).length;
        return {
          docOverflow: doc.scrollWidth - doc.clientWidth,
          headers: heads,
          realHidden: real ? getComputedStyle(real).visibility === 'hidden' : null,
          overlayX: overlay ? Math.round(overlay.getBoundingClientRect().x) : null,
          visibleActionHeads,
        };
      });
      checker.check('720 CSS（PC 200%）不出现整页最小宽度阻断', !hintVisible);
      checker.check('720 CSS 页面无横向溢出', layout.docOverflow <= 0);
      checker.check(
        '720 CSS 保留 4 列（人员/角色/状态/操作）',
        layout.headers.length === 4 && layout.headers.includes('操作'),
      );
      checker.check('720 CSS 任一滚动位置只有一个「操作」表头', layout.visibleActionHeads === 1);
      await screenshot(narrow.page, 'admin-console-narrow-720.png');
      await evidenceShot(narrow.page, 'admin-720-200pct.png');
    } finally {
      await narrow.context.close();
    }

    // ---- viewer：权限拒绝 ----
    const viewer = await openPage(browser, checker, {
      label: 'admin-console-viewer',
      ...canonicalContext('pc'),
    });
    try {
      await gotoApp(viewer.page, baseUrl, {
        path: '/admin',
        device: 'desktop',
        extraQuery: { viewer: '1' },
      });
      const denied = await appears(
        viewer.page,
        '.state-panel--permission-denied',
        25_000,
      );
      checker.check(
        'viewer 进入 /admin：权限拒绝且不渲染管理台',
        denied && (await countOf(viewer.page, '[data-testid="admin-console"]')) === 0,
      );
      await screenshot(viewer.page, 'admin-console-viewer-denied-pc.png');
      await evidenceShot(viewer.page, 'viewer-denied-pc.png');
    } finally {
      await viewer.context.close();
    }

    await waitForAppSettled(page, 300);
    checker.skip(
      '离线提示',
      'DEV 预览无统一离线开关；管理台离线态（admin-offline/状态栏 is-offline）由视图与壳层单测覆盖，真实离线由后续离线旅程验证',
    );
  } finally {
    await context.close();
  }
}
