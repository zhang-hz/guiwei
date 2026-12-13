/**
 * 账号安全与家庭归属 E2E（页面拆分布局）。
 *
 * 页面职责（与 `docs/progress/client-ux-redesign.md` §4.6 一致）：
 * - `/account`：唯一账号安全页——账号就绪提示、用户名隐私、改密、Passkey 列表/撤销（最后因子需恢复码）、
 *   登录设备与「登出其他所有设备」、恢复码轮换；
 * - `/family/settings?tab=security`：家庭归属——「我的账号」入口、转移所有权、退出家庭（owner 显示先转移）；
 * - `/family`：不再承载账号安全表单与账号就绪提示（职责边界断言）。
 *
 * DEV 预览夹具：`data/datasource/dev-preview/{account-security,family}.ts`；
 * `?lastFactor=1` 模拟「无密码 + 仅 1 个 Passkey」，用于验证撤销最后认证因子时的 422 → 恢复码分支。
 * 真实 API 上这些流程由 `tests/security` 账号套件覆盖；本检查聚焦页面可达、二次确认、文案与状态变化。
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
  name: 'account-security',
  title: '账号安全（/account）：改密 / Passkey / 登出其他设备 / 恢复码轮换 + 家庭归属（/family/settings）',
  heavy: false,
};

const NEW_PASSWORD = 'Guiwei-New-123!';
const OLD_PASSWORD = 'Guiwei-Old-123!';

/** 打开账号页并等待账号卡片（账号安全唯一位置）。 */
async function openAccount(page, baseUrl, extraQuery = {}) {
  await gotoApp(page, baseUrl, { path: '/account', device: 'iphone', extraQuery });
  await page.waitForSelector('[data-testid="account-screen"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="account-identity"]', { timeout: 20_000 });
  await waitForAppSettled(page, 600);
}

/** 账号页 Passkey 行定位（行内设备名 + 动作按钮；页面对单行 Passkey 不暴露 id testid）。 */
function passkeyRow(page, deviceName) {
  return page
    .locator('[data-testid="account-passkeys"] .list-row')
    .filter({ hasText: deviceName });
}

/** 打开改密 Sheet 并填写当前密码 + 新密码。 */
async function submitPasswordChange(page, current, next = NEW_PASSWORD) {
  await page.locator('[data-testid="account-password-action"]').click();
  await page.waitForSelector('[data-testid="family-password-sheet"]', { timeout: 15_000 });
  await page.locator('[data-testid="family-password-current"]').fill(current);
  await page.locator('[data-testid="family-password-new"]').fill(next);
  await page.locator('[data-testid="family-password-confirm-input"]').fill(next);
  await page.locator('[data-testid="family-password-submit"]').click();
}

/** 主流程：就绪提示 → Passkey 撤销 → 登出其他设备 → 改密成功/失败 → 恢复码轮换。 */
async function checkAccountPage(page, baseUrl, checker) {
  await openAccount(page, baseUrl);

  // 身份与隐私边界：用户名可见但只用于登录；家庭页/账号页职责不重复提示。
  checker.check(
    '账号：用户名与隐私说明存在',
    (await page.locator('[data-testid="account-login-id"]').count()) === 1 &&
      (await page.locator('[data-testid="account-identity"]').innerText()).includes(
        '用户名只有你和管理员能看到',
      ),
  );
  checker.check(
    '账号：默认账号要素齐全时不再显示就绪提示',
    (await page.locator('[data-testid="account-readiness"]').count()) === 0,
  );

  // Passkey：只渲染摘要字段（无公钥）；撤销有确认 Sheet。
  await page.waitForSelector('[data-testid="account-passkeys"] .list-row', { timeout: 15_000 });
  checker.check(
    'passkey：列出 2 个凭证',
    (await page.locator('[data-testid="account-passkeys"] .list-row').count()) === 2,
  );
  const passkeyText = await page.locator('[data-testid="account-passkeys"]').innerText();
  checker.check('passkey：不渲染公钥字段', !/publicKey|public_key/iu.test(passkeyText));
  checker.check(
    'passkey：不出现「只有一把 Passkey」等家庭页旧提示',
    !/只有一把 Passkey/u.test(passkeyText),
  );
  await passkeyRow(page, 'USB 安全密钥').getByRole('button', { name: '移除' }).click();
  await page.waitForSelector('[data-testid="account-delete-passkey-confirm"]', { timeout: 15_000 });
  checker.check('passkey：移除需确认 Sheet', true);
  await page.locator('[data-testid="account-delete-passkey-confirm"]').click();
  await page.waitForSelector('[data-testid="account-feedback"]', { timeout: 20_000 });
  checker.check(
    'passkey：移除成功反馈',
    /Passkey 已移除/u.test(await page.locator('[data-testid="account-feedback"]').innerText()),
  );
  checker.check(
    'passkey：移除后凭证移除',
    (await passkeyRow(page, 'USB 安全密钥').count()) === 0,
  );

  // 登出其他设备：默认保留当前设备，成功后只留当前会话。
  const revokeAll = page
    .locator('[data-testid="account-sessions"]')
    .getByRole('button', { name: '登出其他所有设备' });
  checker.check('登录设备：提供「登出其他所有设备」', (await revokeAll.count()) === 1);
  await revokeAll.click();
  // 批量登出是破坏性动作：先出现确认层，确认后才执行。
  const revokeOthersConfirm = page
    .locator('[role="dialog"]')
    .getByRole('button', { name: '登出其他设备' });
  await revokeOthersConfirm.waitFor({ state: 'visible', timeout: 15_000 });
  await revokeOthersConfirm.click();
  await page.waitForFunction(
    () => /已登出其他 \d+ 台设备/u.test(document.querySelector('[data-testid="account-feedback"]')?.textContent ?? ''),
    undefined,
    { timeout: 20_000 },
  );
  await waitForAppSettled(page, 400);
  checker.check(
    '登录设备：其他设备已登出，当前设备保留',
    (await page.locator('[data-testid="account-sessions"] .list-row').count()) === 1 &&
      (await page.locator('[data-testid="account-sessions"]').innerText()).includes('当前设备'),
  );

  // 改密成功：反馈 + 其它会话被吊销。
  await submitPasswordChange(page, OLD_PASSWORD);
  await page.waitForSelector('[data-testid="account-feedback"]', { timeout: 20_000 });
  checker.check(
    '改密：成功反馈含密码已更新',
    /密码已更新|其他设备已登出/u.test(await page.locator('[data-testid="account-feedback"]').innerText()),
  );
  checker.check(
    '改密：其他设备会话已吊销',
    (await page.locator('[data-testid="account-sessions"] .list-row').count()) === 1,
  );

  // 改密失败：错误凭证只显示表单错误，不触发全局登出。
  await submitPasswordChange(page, 'wrong');
  await page.waitForSelector('[data-testid="family-password-error"]', { timeout: 15_000 });
  checker.check(
    '改密：错误凭证显示表单错误',
    (await page.locator('[data-testid="family-password-error"]').innerText()).length > 0,
  );
  checker.check('改密：401 不触发全局登出（仍在账号页）', (await currentPathname(page)) === '/account');
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="family-password-sheet"]') === null,
    undefined,
    { timeout: 10_000 },
  );

  // 恢复码轮换：验证 → 10 组一次性展示 → 已保存关闭；不自动吊销当前会话。
  await page.locator('[data-testid="account-recovery-action"]').click();
  await page.waitForSelector('[data-testid="family-recovery-sheet"]', { timeout: 15_000 });
  await page.locator('[data-testid="family-recovery-password"]').fill(NEW_PASSWORD);
  await page.locator('[data-testid="family-recovery-submit"]').click();
  await page.waitForSelector('[data-testid="family-recovery-codes"]', { timeout: 20_000 });
  checker.check(
    '恢复码：一次性展示 10 组',
    (await page.locator('[data-testid="family-recovery-codes"] code').count()) === 10,
  );
  await page.locator('[data-testid="family-recovery-saved"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="family-recovery-sheet"]') === null,
    undefined,
    { timeout: 10_000 },
  );
  checker.check(
    '恢复码：轮换不自动吊销当前会话',
    (await page.locator('[data-testid="account-sessions"] .list-row').count()) === 1,
  );
  await screenshot(page, 'account-security-after-rotate-iphone.png');

  // 账号页不写家庭设置/成员管理（职责边界）。
  checker.check(
    '账号页：使用推入页导航返回，不在内容流放「返回家庭」',
    (await page.locator('[data-scaffold-nav] button[aria-label="返回"]').count()) === 1 &&
      (await page.locator('[data-testid="account-to-family"]').count()) === 0 &&
      (await page.locator('[data-testid="family-members"]').count()) === 0 &&
      (await page.locator('[data-testid="settings-panel-basic"]').count()) === 0,
  );
}

/** 家庭页/家庭设置页职责边界与家庭归属操作。 */
async function checkFamilyBoundary(page, baseUrl, checker) {
  // `/family`：不再出现账号安全表单、密码/Passkey/恢复码入口与账号就绪横幅。
  await gotoApp(page, baseUrl, { path: '/family', device: 'iphone' });
  await page.waitForSelector('[data-testid="family-screen"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="family-settings-entry"]', { timeout: 20_000 });
  const familyHtml = await page.locator('[data-testid="family-screen"]').innerHTML();
  checker.check(
    '家庭页：账号安全迁出（无 family-security / 改密 / Passkey / 恢复码 / 会话）',
    !/family-security|family-password|family-passkey|family-recovery|family-sessions/u.test(familyHtml),
  );
  checker.check(
    '家庭页：不出现账号就绪提示',
    (await page.locator('[data-testid="account-readiness"]').count()) === 0 &&
      !/账号还没完全就绪/u.test(await page.locator('[data-testid="family-screen"]').innerText()),
  );
  checker.check(
    '家庭页：设置入口卡提供家庭设置 / 我的账号 / 安装到主屏',
    (await page.locator('[data-testid="family-entry-settings"]').getAttribute('href')) === '/family/settings' &&
      (await page.locator('[data-testid="family-entry-account"]').getAttribute('href')) === '/account' &&
      (await page.locator('[data-testid="family-entry-install"]').getAttribute('href')) === '/install',
  );

  // `/family/settings?tab=security`：账号与安全选项卡承载家庭归属；我的账号跳 /account。
  await gotoApp(page, baseUrl, {
    path: '/family/settings',
    device: 'iphone',
    query: { tab: 'security' },
  });
  await page.waitForSelector('[data-testid="family-settings-screen"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="settings-panel-security"]', { timeout: 20_000 });
  await waitForAppSettled(page, 600);
  checker.check(
    '家庭设置：账号与安全选项卡可通过 ?tab=security 深链打开',
    (await page.locator('[data-testid="settings-panel-security"]').isVisible()) &&
      (await page.locator('[data-testid="settings-tab-security"]').getAttribute('aria-selected')) === 'true',
  );
  checker.check(
    '家庭设置：本栏无保存条（只有 Sheet 操作）',
    (await page.locator('[data-testid="settings-save-security"]').count()) === 0,
  );
  checker.check(
    '家庭设置：owner 显示「先转移所有权」阻断退出',
    (await page.locator('[data-testid="family-leave-owner-blocked"]').count()) === 1 &&
      (await page.locator('[data-testid="family-leave"]').count()) === 0,
  );

  // 我的账号入口 → /account。
  await page.locator('[data-testid="settings-open-account"]').click();
  await waitForPathname(page, '/account');
  await page.waitForSelector('[data-testid="account-screen"]', { timeout: 20_000 });
  checker.check('家庭设置：「我的账号」跳转 /account', true, page.url());
  await page.goBack();
  await page.waitForSelector('[data-testid="family-settings-screen"]', { timeout: 20_000 });

  // 转移所有权：选择目标 → 二次确认 → 角色降为 admin → 出现退出家庭入口。
  await page.waitForSelector('[data-testid="family-transfer-ownership"]', { timeout: 20_000 });
  await page.locator('[data-testid="family-transfer-ownership"]').click();
  await page.waitForSelector('[data-testid="family-transfer-sheet"]', { timeout: 15_000 });
  checker.check(
    '所有权：目标候选存在',
    (await page.locator('[data-testid^="family-transfer-target-"]').count()) >= 1,
  );
  await page.locator('[data-testid="family-transfer-target-member-preview-admin"]').click();
  await page.locator('[data-testid="family-transfer-next"]').click();
  await page.waitForSelector('[data-testid="family-transfer-confirm"]', { timeout: 15_000 });
  checker.check('所有权：二次确认步骤出现', true);
  await page.locator('[data-testid="family-transfer-confirm"]').click();
  await page.waitForFunction(
    () => /所有权已转移/u.test(document.querySelector('[data-testid="family-feedback"]')?.textContent ?? ''),
    undefined,
    { timeout: 20_000 },
  );
  checker.check('所有权：转移成功反馈', true);
  await waitForAppSettled(page, 800);
  checker.check(
    '退出家庭：转移后非 owner 出现退出入口',
    (await page.locator('[data-testid="family-leave"]').count()) === 1 &&
      (await page.locator('[data-testid="family-leave-owner-blocked"]').count()) === 0,
  );
  await screenshot(page, 'account-security-transfer-iphone.png');

  // 退出家庭：二次确认 Sheet → 回到登录页（会话清空）。
  await page.locator('[data-testid="family-leave"]').click();
  await page.waitForSelector('[data-testid="family-leave-sheet"]', { timeout: 15_000 });
  checker.check('退出家庭：二次确认 Sheet 出现', true);
  await page.locator('[data-testid="family-leave-confirm"]').click();
  await waitForPathname(page, '/onboarding');
  checker.check('退出家庭：确认后回到登录页', true, page.url());
}

/** ?lastFactor=1：撤销最后一个认证因子 → 422 要求恢复码 → 错码 401 → 正确码成功。 */
async function checkLastFactor(page, baseUrl, checker) {
  await openAccount(page, baseUrl, { lastFactor: '1' });
  await page.waitForSelector('[data-testid="account-passkeys"] .list-row', { timeout: 15_000 });
  checker.check(
    'lastFactor：仅有 1 个 Passkey',
    (await page.locator('[data-testid="account-passkeys"] .list-row').count()) === 1,
  );
  checker.check(
    'lastFactor：账号就绪提示出现（缺密码/次设备 Passkey）',
    (await page.locator('[data-testid="account-readiness"]').count()) === 1,
  );
  await passkeyRow(page, 'iPhone · 本机面容').getByRole('button', { name: '撤销' }).click();
  await page.waitForSelector('[data-testid="account-delete-passkey-confirm"]', { timeout: 15_000 });
  await page.locator('[data-testid="account-delete-passkey-confirm"]').click();
  await page.waitForSelector('#account-delete-recovery', { timeout: 15_000 });
  checker.check('lastFactor：422 后追加恢复码输入', true);
  await page.locator('#account-delete-recovery').fill('BAD-CODE');
  await page.locator('[data-testid="account-delete-passkey-confirm"]').click();
  await page.waitForSelector('[data-testid="account-delete-passkey-error"]', { timeout: 15_000 });
  checker.check(
    'lastFactor：错误恢复码显示错误',
    (await page.locator('[data-testid="account-delete-passkey-error"]').innerText()).length > 0,
  );
  await page.locator('#account-delete-recovery').fill('ABCD-EFGH');
  await page.locator('[data-testid="account-delete-passkey-confirm"]').click();
  await page.waitForFunction(
    () => /还没有 Passkey/u.test(document.querySelector('[data-testid="account-passkeys"]')?.textContent ?? ''),
    undefined,
    { timeout: 20_000 },
  );
  checker.check('lastFactor：正确恢复码撤销最后凭证', true);
  await screenshot(page, 'account-security-last-factor-iphone.png');
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    checker.skip('账号安全 E2E', 'preview（生产构建无后端）下账号接口 401/不可用；本检查依赖 DEV 预览会话与 fixture');
    return;
  }
  const { context, page } = await openPage(browser, checker, { label: 'account-security', ...canonicalContext('iphone') });
  try {
    await checkAccountPage(page, baseUrl, checker);
    await checkFamilyBoundary(page, baseUrl, checker);
  } finally {
    await context.close();
  }

  const second = await openPage(browser, checker, { label: 'account-security-lastfactor', ...canonicalContext('iphone') });
  try {
    await checkLastFactor(second.page, baseUrl, checker);
  } finally {
    await second.context.close();
  }

  checker.skip(
    '账号安全：互斥 body 422 / 未知成员 404 / 非 owner 退出 204',
    'DEV 预览夹具 selfRole 固定 owner 且表单只提供单一验证方式，无法伪造互斥 body/未知成员/非 owner 会话；这些错误路径由 features/family 组件测试与真实 API 套件覆盖',
  );
}
