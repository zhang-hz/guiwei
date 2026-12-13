/**
 * P4d-3 批次 A 页面 E2E：`/notifications`、`/inbox`、`/trash`（真实数据页面，选择器见 p4-frontend §50）。
 *
 * dev：DEV 预览数据源（notify 夹具 3 条通知/3 条提醒；items 夹具含待归位与回收站数据）下断言
 * 七态壳层、列表、筛选/已读/忽略/全部已读、提醒开关、待归位移动入口、回收站保留说明与恢复/彻底删除入口。
 * preview：无后端时受保护路由按会话语义重定向 `/onboarding` + standalone 壳层。
 *
 * 不静默放宽：若夹具数据变化导致某断言无法成立，使用 checker.skip + 具体原因，不放宽为 any/true。
 */

import {
  currentPathname,
  gotoApp,
  openPage,
  screenshot,
  waitForAppSettled,
  waitForPathname,
} from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'notify-pages',
  title: 'P4d-3 批次 A：提醒中心 / 待归位 / 回收站真实数据断言',
  heavy: false,
};

const NO_BACKEND_CONSOLE_IGNORE = [
  /Failed to load resource: the server responded with a status of 404 \(Not Found\)/u,
];

/** 读取 data-state 并断言页面处于可交互状态（ready/empty 均合法，error 非法）。 */
async function checkScreenState(checker, page, label, testid) {
  const screen = page.locator(`[data-testid="${testid}"]`);
  await screen.waitFor({ state: 'visible', timeout: 20_000 });
  const state = await screen.getAttribute('data-state');
  checker.check(`${label}：页面七态非 error`, state !== null && state !== 'error', `state=${String(state)}`);
  return screen;
}

/** 通知中心真实页面断言与交互。 */
async function checkNotifications(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/notifications', device: 'iphone' });
  await checkScreenState(checker, page, 'notifications', 'notifications-screen');
  checker.check('notifications：文档标题「提醒中心」', (await page.title()).includes('提醒中心'));
  checker.check('notifications：全部已读按钮存在', (await page.locator('[data-testid="notifications-mark-all"]').count()) === 1);
  checker.check(
    'notifications：全部/未读筛选存在',
    (await page.locator('[data-testid="notifications-filter-all"]').count()) === 1
      && (await page.locator('[data-testid="notifications-filter-unread"]').count()) === 1,
  );
  checker.check('notifications：列表容器存在', (await page.locator('[data-testid="notifications-list"]').count()) === 1);
  const rows = page.locator('[data-testid^="notification-row-"]');
  const rowCount = await rows.count();
  checker.check('notifications：通知行存在（夹具 2+ 条）', rowCount >= 2, `rows=${rowCount}`);
  checker.check('notifications：提醒规则区存在', (await page.locator('[data-testid="notifications-reminders"]').count()) === 1);
  const reminderRows = page.locator('[data-testid^="reminder-row-"]');
  checker.check('notifications：提醒规则行存在', (await reminderRows.count()) >= 1, `reminders=${await reminderRows.count()}`);

  // 未读筛选：切换后 aria-selected 生效且列表仍在。
  await page.locator('[data-testid="notifications-filter-unread"]').click();
  await waitForAppSettled(page, 400);
  checker.check(
    'notifications：未读筛选 aria-selected=true',
    (await page.locator('[data-testid="notifications-filter-unread"]').getAttribute('aria-selected')) === 'true',
  );
  checker.check('notifications：未读筛选后列表容器保留', (await page.locator('[data-testid="notifications-list"]').count()) === 1);
  await page.locator('[data-testid="notifications-filter-all"]').click();
  await waitForAppSettled(page, 300);

  // 单条已读：第一行执行已读 → 反馈条出现且行状态变为 read。
  const firstRow = rows.first();
  const firstRowTestId = await firstRow.getAttribute('data-testid');
  const firstId = (firstRowTestId ?? '').replace('notification-row-', '');
  checker.check('notifications：首行 id 可解析', firstId.length > 0, String(firstRowTestId));
  if (firstId.length > 0) {
    // 行内动作收进「更多」菜单：先打开菜单，再点「标为已读」。
    const actionsTrigger = page.locator(`[data-testid="notification-actions-${firstId}-trigger"]`);
    const readButton = page.locator(`[data-testid="notification-actions-${firstId}-item-read"]`);
    if ((await actionsTrigger.count()) === 1) {
      await actionsTrigger.click();
      await readButton.click();
      await page.waitForFunction(
        (id) =>
          document.querySelector(`[data-testid="notification-row-${id}"]`)?.getAttribute('data-state') === 'read',
        firstId,
        { timeout: 10_000 },
      );
      const rowState = await page.locator(`[data-testid="notification-row-${firstId}"]`).getAttribute('data-state');
      checker.check('notifications：单条已读后行状态为 read', rowState === 'read', `state=${String(rowState)}`);
      checker.check(
        'notifications：单条操作无错误反馈',
        (await page.locator('[data-testid="notifications-feedback"][data-tone="error"]').count()) === 0,
      );
    } else {
      checker.skip('notifications：单条已读交互', '首行已为 read（夹具状态变化），无法点击已读按钮');
    }
  }

  // 全部已读：反馈条出现。
  await page.locator('[data-testid="notifications-mark-all"]').click();
  await page.waitForSelector('[data-testid="notifications-feedback"]', { timeout: 10_000 });
  checker.check('notifications：全部已读后反馈条存在', (await page.locator('[data-testid="notifications-feedback"]').count()) === 1);
  await screenshot(page, 'notifications-ready-dev.png');

  // 提醒开关：首个 toggle 点击后 aria-checked 翻转。
  const toggle = page.locator('[data-testid^="reminder-toggle-"]').first();
  await toggle.scrollIntoViewIfNeeded();
  const before = await toggle.getAttribute('aria-checked');
  await toggle.evaluate((element) => element.click());
  await waitForAppSettled(page, 400);
  const after = await page.locator('[data-testid^="reminder-toggle-"]').first().getAttribute('aria-checked');
  checker.check('notifications：提醒开关切换 aria-checked 翻转', before !== after, `${String(before)}→${String(after)}`);
}

/** 待归位页面：列表、移动入口、移动 Sheet。 */
async function checkInbox(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/inbox', device: 'iphone' });
  await checkScreenState(checker, page, 'inbox', 'inbox-screen');
  checker.check('inbox：列表容器存在', (await page.locator('[data-testid="inbox-list"]').count()) === 1);
  const rows = page.locator('[data-testid^="inbox-row-"]');
  const rowCount = await rows.count();
  checker.check('inbox：待归位行存在（夹具）', rowCount >= 1, `rows=${rowCount}`);
  if (rowCount >= 1) {
    const firstTestId = await rows.first().getAttribute('data-testid');
    const firstId = (firstTestId ?? '').replace('inbox-row-', '');
    checker.check('inbox：移动入口存在', (await page.locator(`[data-testid="inbox-move-${firstId}"]`).count()) === 1);
    await page.locator(`[data-testid="inbox-move-${firstId}"]`).click();
    await page.waitForSelector('[data-testid="inbox-move-sheet"]', { timeout: 10_000 });
    checker.check('inbox：移动位置 Sheet 打开', (await page.locator('[data-testid="inbox-move-sheet"]').count()) === 1);
    checker.check('inbox：Sheet 含待归位/格位入口', (await page.locator('[data-testid="inbox-move-inbox"]').count()) === 1);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="inbox-move-sheet"]', { state: 'detached', timeout: 10_000 });
  } else {
    checker.skip('inbox：移动入口/Sheet', '夹具无待归位数据，列表为空态；待真实 API 双家庭夹具补');
  }
  await screenshot(page, 'inbox-ready-dev.png');
}

/** 回收站页面：保留说明、恢复/彻底删除入口、删除确认。 */
async function checkTrash(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/trash', device: 'iphone' });
  await checkScreenState(checker, page, 'trash', 'trash-screen');
  checker.check('trash：保留期说明存在', (await page.locator('[data-testid="trash-retention-note"]').count()) === 1);
  checker.check('trash：列表容器存在', (await page.locator('[data-testid="trash-list"]').count()) === 1);
  const rows = page.locator('[data-testid^="trash-row-"]');
  const rowCount = await rows.count();
  checker.check('trash：回收站行存在（夹具）', rowCount >= 1, `rows=${rowCount}`);
  if (rowCount >= 1) {
    const firstTestId = await rows.first().getAttribute('data-testid');
    const firstId = (firstTestId ?? '').replace('trash-row-', '');
    checker.check('trash：恢复入口存在', (await page.locator(`[data-testid="trash-restore-${firstId}"]`).count()) === 1);
    checker.check('trash：彻底删除入口存在', (await page.locator(`[data-testid="trash-purge-${firstId}"]`).count()) === 1);
    await page.locator(`[data-testid="trash-purge-${firstId}"]`).click();
    await page.waitForSelector(`[data-testid="trash-purge-confirm-${firstId}"]`, { timeout: 10_000 });
    checker.check('trash：彻底删除二次确认出现', (await page.locator(`[data-testid="trash-purge-confirm-${firstId}"]`).count()) === 1);
    await page.locator(`[data-testid="trash-purge-cancel-${firstId}"]`).click();
    checker.check(
      'trash：取消后确认条消失',
      (await page.locator(`[data-testid="trash-purge-confirm-${firstId}"]`).count()) === 0,
    );
  } else {
    checker.skip('trash：恢复/彻底删除入口', '夹具无回收站数据，列表为空态；待真实 API 双家庭夹具补');
  }
  await screenshot(page, 'trash-ready-dev.png');
}

/** dev：三页真实数据断言。 */
async function checkDevPages(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'notify-dev',
    ...canonicalContext('iphone'),
  });
  try {
    await checkNotifications(page, baseUrl, checker);
    await checkInbox(page, baseUrl, checker);
    await checkTrash(page, baseUrl, checker);
  } finally {
    await context.close();
  }
}

/** preview：未认证访问三页按会话语义引导。 */
async function checkPreviewGuard(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'notify-preview',
    ...canonicalContext('iphone'),
    ignoreConsolePatterns: NO_BACKEND_CONSOLE_IGNORE,
  });
  try {
    for (const path of ['/notifications', '/inbox', '/trash']) {
      await gotoApp(page, baseUrl, { path, device: 'iphone' });
      await waitForPathname(page, '/onboarding', 20_000);
      await page.waitForSelector('.app--standalone', { timeout: 15_000 });
      checker.check(`preview：${path} 未认证被会话引导到 /onboarding`, (await currentPathname(page)) === '/onboarding');
      checker.check(`preview：${path} 重定向后为 standalone 壳层`, (await page.locator('.app--standalone').count()) === 1);
    }
    await screenshot(page, 'notify-preview-session-guard.png');
  } finally {
    await context.close();
  }
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    await checkPreviewGuard(browser, baseUrl, checker);
    return;
  }
  await checkDevPages(browser, baseUrl, checker);
}
