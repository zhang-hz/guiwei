/**
 * 家庭页 E2E（信息架构）：`/family` 四块首页 + `/family/settings` 五个设置选项卡。
 *
 * 断言依据 `docs/progress/client-ux-redesign.md` §4.10 与 `docs/progress/family-page-implementation.md`：
 * - `/family`：家庭卡 / 统计 / 成员管理卡 / 设置入口卡四块；整页邀请入口唯一；不出现设置表单、
 *   账号就绪提示、密码/Passkey/恢复码表单与导出/AI 表单；成员行打开成员 Sheet（角色即时保存）；
 * - `/family/settings`：`?tab=basic|appearance|ai|security|data` 深链恢复、五栏独立保存条、
 *   页签未保存圆点、离开前唯一一次确认、只读角色每栏一条原因；
 * - 成员管理：邀请 Sheet 一次性链接、待处理邀请可撤销；
 * - 设置入口卡三条路由（家庭设置 / 我的账号 / 安装到主屏）。
 *
 * DEV 预览夹具：`data/datasource/dev-preview/family.ts`（含 `family.patch` 写回与版本递增）。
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
  name: 'family-pages',
  title: '家庭页：/family 四块首页 + /family/settings 五选项卡 / 成员 Sheet / 邀请 / 只读角色',
  heavy: false,
};

/** 等待家庭首页渲染稳定。 */
async function openFamily(page, baseUrl, extraQuery = {}) {
  await gotoApp(page, baseUrl, { path: '/family', device: 'iphone', extraQuery });
  await page.waitForSelector('[data-testid="family-screen"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="family-settings-entry"]', { timeout: 20_000 });
  await waitForAppSettled(page, 600);
}

/** 打开家庭设置指定选项卡并等待页面稳定。 */
async function openSettings(page, baseUrl, tab, extraQuery = {}) {
  await gotoApp(page, baseUrl, {
    path: '/family/settings',
    device: 'iphone',
    query: { tab },
    extraQuery,
  });
  await page.waitForSelector('[data-testid="family-settings-screen"]', { timeout: 20_000 });
  await page.waitForSelector(`[data-testid="settings-panel-${tab}"]`, { timeout: 20_000 });
  await waitForAppSettled(page, 600);
}

/** `/family` 四块信息架构 + 职责边界 + 设置入口卡。 */
async function checkFamilyHome(page, baseUrl, checker) {
  await openFamily(page, baseUrl);

  checker.check(
    '家庭页：四块结构齐全（家庭卡/统计/成员卡/设置入口卡）',
    (await page.locator('[data-testid="family-identity"]').count()) === 1 &&
      (await page.locator('[data-testid="family-stats-card"]').count()) === 1 &&
      (await page.locator('[data-testid="family-members"]').count()) === 1 &&
      (await page.locator('[data-testid="family-settings-entry"]').count()) === 1,
  );
  checker.check(
    '家庭页：统计四项（成员/房间/柜子/物品）',
    (await page.locator('[data-testid="family-stats"]').count()) === 1 &&
      (await page.locator('[data-testid="family-stats"]').innerText()).includes('物品'),
  );
  checker.check(
    '家庭页：时区显示中文名，不出现 IANA 原文',
    (await page.locator('[data-testid="family-identity"]').innerText()).includes('中国标准时间') &&
      !/Asia\/Shanghai/u.test(await page.locator('[data-testid="family-identity"]').innerText()),
  );
  checker.check(
    '家庭页：整页邀请入口恰好 1 个',
    (await page.locator('[data-testid="family-invite-primary"]').count()) === 1,
  );
  checker.check(
    '家庭页：不出现设置表单/导出/AI 区块',
    (await page.locator('#family-name').count()) === 0 &&
      (await page.locator('[data-testid="settings-panel-basic"]').count()) === 0 &&
      (await page.locator('[data-testid="settings-export-row"]').count()) === 0 &&
      (await page.locator('[data-testid="account-readiness"]').count()) === 0,
  );
  checker.check(
    '家庭页：不出现账号安全表单',
    (await page.locator('[data-testid="family-password"]').count()) === 0 &&
      (await page.locator('[data-testid="account-passkeys"]').count()) === 0,
  );
  checker.check(
    '家庭页：设置入口卡三条路由',
    (await page.locator('[data-testid="family-entry-settings"]').getAttribute('href')) === '/family/settings' &&
      (await page.locator('[data-testid="family-entry-account"]').getAttribute('href')) === '/account' &&
      (await page.locator('[data-testid="family-entry-install"]').getAttribute('href')) === '/install',
  );
  await screenshot(page, 'family-home-iphone.png');
}

/** 成员行 → 成员 Sheet：角色即时保存、owner 保护；邀请 Sheet 一次性链接与撤销。 */
async function checkMembers(page, baseUrl, checker) {
  await openFamily(page, baseUrl);
  checker.check(
    '成员卡：4 位成员行且「你」标记存在',
    (await page.locator('[data-testid^="family-member-"]:not([data-testid*="sheet"])').count()) >= 4 &&
      (await page.locator('[data-testid="family-members"]').innerText()).includes('（你）'),
  );

  // 成员 Sheet：打开可管理成员，切换角色 chip 即时保存并给行内反馈。
  await page.locator('[data-testid="family-member-member-preview-admin"]').click();
  await page.waitForSelector('[data-testid="family-member-sheet"]', { timeout: 15_000 });
  checker.check(
    '成员 Sheet：角色 chips 与加入时间',
    (await page.locator('[data-testid^="family-member-role-"]').count()) >= 1 &&
      (await page.locator('[data-testid="family-member-sheet"]').innerText()).includes('加入时间'),
  );
  await page.locator('[data-testid="family-member-role-viewer"]').click();
  await page.waitForSelector('[data-testid="family-member-sheet-feedback"]', { timeout: 20_000 });
  checker.check(
    '成员 Sheet：角色变更即时保存并给出行内反馈',
    (await page.locator('[data-testid="family-member-sheet-feedback"]').innerText()).includes('角色已更新'),
  );
  await screenshot(page, 'family-member-sheet-iphone.png');
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="family-member-sheet"]') === null,
    undefined,
    { timeout: 10_000 },
  );

  // 邀请：创建一次性链接（/join/），关闭后在待处理邀请区可撤销。
  await page.locator('[data-testid="family-invite-primary"]').click();
  await page.waitForSelector('[data-testid="family-invite-sheet"]', { timeout: 15_000 });
  await page.locator('[data-testid="family-invite-create"]').click();
  await page.waitForSelector('[data-testid="family-invite-link"]', { timeout: 20_000 });
  checker.check(
    '邀请：一次性链接为站内 /join/ 地址',
    /\/join\//u.test(await page.locator('[data-testid="family-invite-link"]').innerText()),
  );
  await page.locator('[data-testid="family-invite-done"]').click();
  await page.waitForSelector('[data-testid="family-invitations"]', { timeout: 20_000 });
  checker.check('待处理邀请区出现（无邀请时不渲染占位）', true);
  const revoke = page.locator('[data-testid="family-invitation-revoke-invite-preview-active"]');
  checker.check('待处理邀请：可撤销入口存在', (await revoke.count()) === 1);
  if ((await revoke.count()) === 1) {
    await revoke.click();
    checker.check('待处理邀请：撤销需二次点击确认', (await revoke.innerText()).includes('确认撤销'));
    await revoke.click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="family-invitation-revoke-invite-preview-active"]')
          ?.hasAttribute('disabled') === true,
      undefined,
      { timeout: 20_000 },
    );
    checker.check('待处理邀请：撤销后行内动作禁用（已撤销）', true);
  }
  await screenshot(page, 'family-invitations-iphone.png');
}

/** 设置页五选项卡：深链、页签结构、独立保存条、未保存标记与离开确认。 */
async function checkSettingsTabs(page, baseUrl, checker) {
  await openSettings(page, baseUrl, 'basic');
  checker.check(
    '设置页：五个选项卡（基本信息/外观与材质/AI 与隐私/账号与安全/数据与恢复）',
    (await page.locator('[data-testid^="settings-tab-"]').count()) === 5 &&
      (await page.locator('[data-testid="settings-tab-basic"]').innerText()).includes('基本信息') &&
      (await page.locator('[data-testid="settings-tab-data"]').innerText()).includes('数据与恢复'),
  );
  checker.check(
    '设置页：默认基本信息栏可见，角色 tablist 语义',
    (await page.locator('[data-testid="settings-tabpanel-basic"]').isVisible()) &&
      (await page.locator('[data-testid="family-settings-tabs"]').getAttribute('role')) === 'tablist',
  );
  checker.check(
    '设置页：默认无保存条（未改动）',
    (await page.locator('[data-testid="settings-save-basic"]').count()) === 0,
  );

  // 未保存标记：改名后出现保存条 + 页签圆点，保存后消失。
  const nameInput = page.locator('#family-name');
  const originalName = await nameInput.inputValue();
  const nextName = `${originalName.slice(0, 12)}·E2E`;
  await nameInput.fill(nextName);
  await page.waitForSelector('[data-testid="settings-save-basic"]', { timeout: 10_000 });
  checker.check(
    '设置页：有改动才出现保存条，页签显示未保存圆点',
    (await page.locator('.settings-tabs__dot').count()) >= 1 &&
      (await page.locator('[data-testid="settings-save-button-basic"]').count()) === 1,
  );
  await page.locator('[data-testid="settings-save-button-basic"]').click();
  await page.waitForSelector('[data-testid="settings-status-basic"]', { timeout: 20_000 });
  checker.check(
    '设置页：保存成功行内反馈「已保存」',
    (await page.locator('[data-testid="settings-status-basic"]').innerText()).includes('已保存'),
  );
  await page.waitForFunction(
    () => document.querySelector('.settings-tabs__dot') === null,
    undefined,
    { timeout: 15_000 },
  );
  checker.check('设置页：保存后未保存圆点消失', (await page.locator('.settings-tabs__dot').count()) === 0);
  await screenshot(page, 'family-settings-iphone.png');

  // 离开确认：再次修改 → 返回 → 只出现一次确认 Sheet → 继续编辑；再放弃并离开。
  await nameInput.fill(`${originalName.slice(0, 12)}·放弃`);
  await page.waitForSelector('.settings-tabs__dot', { timeout: 10_000 });
  await page.locator('.screen__nav button[aria-label="返回"]').click();
  await page.waitForSelector('[data-testid="family-settings-leave-confirm"]', { timeout: 15_000 });
  checker.check('设置页：离开有未保存修改时出现确认 Sheet', true);
  await page.locator('[data-testid="family-settings-leave-confirm-cancel"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="family-settings-leave-confirm"]') === null,
    undefined,
    { timeout: 10_000 },
  );
  checker.check('设置页：继续编辑留在设置页且草稿保留', (await page.locator('#family-name').inputValue()).includes('放弃'));
  await screenshot(page, 'family-settings-leave-confirm-iphone.png');
  await page.locator('.screen__nav button[aria-label="返回"]').click();
  await page.waitForSelector('[data-testid="family-settings-leave-confirm-confirm"]', { timeout: 15_000 });
  await page.locator('[data-testid="family-settings-leave-confirm-confirm"]').click();
  await waitForPathname(page, '/family');
  checker.check('设置页：放弃并离开回到家庭首页', (await currentPathname(page)) === '/family');

  // 其余三个选项卡内容与深链：外观/AI/数据。
  await openSettings(page, baseUrl, 'appearance');
  checker.check(
    '设置页：外观与材质栏（视觉方向/玻璃强度/减少动态）',
    (await page.locator('[data-testid="settings-tab-appearance"]').getAttribute('aria-selected')) === 'true' &&
      (await page.locator('[data-testid="settings-appearance-mood-studio"]').count()) === 1 &&
      (await page.locator('text=减少动态').count()) >= 1,
  );
  await page.locator('[data-testid="settings-appearance-mood-studio"]').click();
  await page.waitForSelector('[data-testid="settings-save-appearance"]', { timeout: 10_000 });
  checker.check('设置页：外观改动出现本栏保存条（不即时保存）', (await page.locator('[data-testid="settings-save-button-appearance"]').count()) === 1);
  await page.locator('[data-testid="settings-save-button-appearance"]').click();
  await page.waitForSelector('[data-testid="settings-status-appearance"]', { timeout: 20_000 });
  checker.check('设置页：外观保存成功', (await page.locator('[data-testid="settings-status-appearance"]').innerText()).includes('已保存'));

  await openSettings(page, baseUrl, 'ai');
  checker.check(
    '设置页：AI 与隐私栏（家庭开关/成员可用性/本月用量）',
    (await page.locator('[data-testid="settings-tab-ai"]').getAttribute('aria-selected')) === 'true' &&
      (await page.getByRole('switch', { name: '家庭 AI 开关' }).count()) === 1 &&
      (await page.locator('[data-testid="settings-ai-usage"]').count()) === 1,
  );

  await openSettings(page, baseUrl, 'data');
  checker.check(
    '设置页：数据与恢复栏（导出/回收站/安装到主屏）',
    (await page.locator('[data-testid="settings-tab-data"]').getAttribute('aria-selected')) === 'true' &&
      (await page.locator('[data-testid="settings-export-row"]').count()) === 1 &&
      (await page.locator('[data-testid="settings-trash"]').count()) === 1 &&
      (await page.locator('[data-testid="settings-install"]').count()) === 1,
  );
  await screenshot(page, 'family-settings-data-iphone.png');
}

/** 只读角色：每栏一条原因、控件禁用、不渲染保存条；家庭页邀请禁用并给原因。 */
async function checkViewerReadOnly(page, baseUrl, checker) {
  await openFamily(page, baseUrl, { viewer: '1' });
  checker.check(
    '只读家庭页：邀请入口禁用并给一句原因',
    (await page.locator('[data-testid="family-invite-primary"]').isDisabled()) &&
      (await page.locator('[data-testid="family-invite-permission"]').count()) === 1,
  );
  await page.locator('[data-testid="family-member-member-preview-admin"]').click();
  await page.waitForSelector('[data-testid="family-member-sheet"]', { timeout: 15_000 });
  checker.check(
    '只读成员 Sheet：角色只读并给原因',
    (await page.locator('[data-testid="family-member-role-readonly"]').count()) === 1 &&
      (await page.locator('[data-testid^="family-member-role-"]').count()) === 0,
  );
  await page.keyboard.press('Escape');

  await openSettings(page, baseUrl, 'basic', { viewer: '1' });
  checker.check(
    '只读设置页：基本信息栏一条原因 + 控件禁用 + 无保存条',
    (await page.locator('[data-testid="settings-readonly-basic"]').count()) === 1 &&
      (await page.locator('#family-name').isDisabled()) &&
      (await page.locator('[data-testid="settings-save-basic"]').count()) === 0,
  );
  await openSettings(page, baseUrl, 'appearance', { viewer: '1' });
  checker.check(
    '只读设置页：外观栏原因条存在',
    (await page.locator('[data-testid="settings-readonly-appearance"]').count()) === 1,
  );
  await screenshot(page, 'family-settings-viewer-iphone.png');
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    checker.skip('家庭页 E2E', 'preview（生产构建无后端）下家庭接口 401；本检查依赖 DEV 预览会话与 fixture');
    return;
  }
  const { context, page } = await openPage(browser, checker, { label: 'family-pages', ...canonicalContext('iphone') });
  try {
    await checkFamilyHome(page, baseUrl, checker);
    await checkMembers(page, baseUrl, checker);
    await checkSettingsTabs(page, baseUrl, checker);
  } finally {
    await context.close();
  }

  const viewer = await openPage(browser, checker, { label: 'family-pages-viewer', ...canonicalContext('iphone') });
  try {
    await checkViewerReadOnly(viewer.page, baseUrl, checker);
  } finally {
    await viewer.context.close();
  }
}
