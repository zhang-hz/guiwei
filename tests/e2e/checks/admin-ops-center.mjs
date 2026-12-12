/**
 * 运维中心「值班台」E2E（M0–M6 重排）。
 *
 * 覆盖（`docs/progress/ops-center-implementation.md` §3 与 `ops-center-redesign.md`）：
 * - M0 运行结论：一句结论/支撑摘要/快照年龄/关注项与「刷新」；
 * - M1 数据恢复 + M2 站点与发布：域状态卡（状态徽标/headline/指标/脚注/详情入口）、低风险动作；
 * - M3 主机与计划横带、M4 最近活动、M5 默认折叠的 CLI 交接（只有复制，不提供执行入口）、M6 数据脚注；
 * - T1 低风险队列：二次确认弹窗（命令/影响/失败后果/审计）→ 提交 → 结果条 → 成功/失败重放；
 * - 一等降级态：`?ops=warn|stale|local|empty` 与 `?ops-action=fail`；
 * - 详情 Inspector 深链 `?detail=backup` 与 Esc 清参数；
 * - 首屏无原始表格、无 CLI 直出、无导出 CSV 按钮；普通页面术语词表断言。
 *
 * 仅 dev：数据来自 `data/datasource/dev-preview/ops.ts`（状态聚合与动作队列夹具）。
 * 真实主机状态文件与 OSS/证书字段组合由部署后走查；本检查不触网、不执行任何主机命令。
 */

import {
  gotoApp,
  openPage,
  screenshot,
  waitForAppSettled,
} from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'admin-ops-center',
  title: '运维中心：M0–M6 值班台 / 低风险操作确认与结果 / 降级态 / 详情深链 / CLI 只读交接',
  heavy: false,
};

/** 打开运维中心（可带预览态参数）并等待值班台稳定。 */
async function openOpsCenter(page, baseUrl, extraQuery = {}) {
  await gotoApp(page, baseUrl, {
    path: '/admin/ops/center',
    device: 'desktop',
    extraQuery,
  });
  await page.waitForSelector('[data-testid="admin-view-ops-center"]', { timeout: 30_000 });
  await waitForAppSettled(page, 900);
}

/** 读取当前查询参数。 */
async function queryOf(page) {
  return page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
}

/** M0–M6 结构与首屏信息纪律。 */
async function checkStructure(page, baseUrl, checker) {
  await openOpsCenter(page, baseUrl);
  checker.check(
    'M0：运行结论条（标题/支撑摘要/快照年龄/刷新）',
    (await page.locator('[data-testid="admin-ops-health"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-health-title"]').innerText()).length > 0 &&
      (await page.locator('[data-testid="admin-ops-health-supporting"]').innerText()).length > 0 &&
      (await page.locator('[data-testid="admin-ops-center-refresh"]').count()) === 1,
  );
  checker.check(
    'M1/M2：数据恢复与站点与发布两张证据卡',
    (await page.locator('[data-testid="admin-ops-backup"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-releases"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-backup-headline"]').innerText()).length > 0 &&
      (await page.locator('[data-testid="admin-ops-releases-headline"]').innerText()).length > 0,
  );
  checker.check(
    'M1/M2：状态徽标、指标与详情入口存在',
    (await page.locator('[data-testid="admin-ops-backup-status"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-releases-status"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-certificate"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-detail-backup"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-detail-site"]').count()) === 1,
  );
  checker.check(
    'M3：主机与计划横带（磁盘/计划任务/下次执行）',
    (await page.locator('[data-testid="admin-ops-system"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-disk"]').count()) >= 1 &&
      (await page.locator('[data-testid="admin-ops-host-timers"]').innerText()).length > 0 &&
      (await page.locator('[data-testid="admin-ops-host-next"]').innerText()).length > 0,
  );
  checker.check(
    'M4：最近活动事件流 + 审计/任务/存储关联入口',
    (await page.locator('[data-testid="admin-ops-recent"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-link-audit"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-link-jobs"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-link-storage"]').count()) === 1,
  );
  checker.check(
    'M5：CLI 交接默认折叠（只读提示，不直出命令）',
    (await page.locator('[data-testid="admin-ops-cli"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-cli-toggle"]').getAttribute('aria-expanded')) === 'false' &&
      (await page.locator('[data-testid="admin-ops-cli-body"]').count()) === 0 &&
      (await page.locator('[data-testid="admin-ops-cli-expand"]').count()) === 1,
  );
  checker.check(
    'M6：数据脚注（只读快照来源/生成时间/刷新周期/手册入口）',
    (await page.locator('[data-testid="admin-ops-center-footnote"]').innerText()).includes('只读状态快照') &&
      (await page.locator('[data-testid="admin-ops-center-docs"]').count()) === 1,
  );
  checker.check(
    '首屏：无原始数据表、无导出 CSV 按钮',
    (await page.locator('[data-testid="admin-view-ops-center"] table').count()) === 0 &&
      (await page.locator('[data-testid="admin-export"]').count()) === 0,
  );
  const bodyText = await page.locator('[data-testid="admin-view-ops-center"]').innerText();
  checker.check(
    '普通页面术语：不出现旧卡片标题与原始键名（owner banner / 演练计数原始键 / 深链）',
    !/仅 CLI 的运维操作|owner 只读|演练计数|深链/u.test(bodyText),
  );
  await screenshot(page, 'admin-ops-center-pc.png');

  // M5 展开：复制命令 + 手册位置；不出现执行按钮/参数输入。
  await page.locator('[data-testid="admin-ops-cli-toggle"]').click();
  await page.waitForSelector('[data-testid="admin-ops-cli-body"]', { timeout: 15_000 });
  checker.check(
    'M5 展开：4 条主机命令为可复制交接，不提供 Web 执行入口',
    (await page.locator('[data-testid^="admin-ops-cli-item-"]').count()) === 4 &&
      (await page.locator('[data-testid^="admin-ops-cli-copy-"]').count()) === 4 &&
      (await page.locator('[data-testid="admin-ops-cli-body"] button:has-text("执行")').count()) === 0 &&
      (await page.locator('[data-testid="admin-ops-cli-body"] input').count()) === 0,
  );
  checker.check(
    'M5：恢复命令标注覆盖数据库警示与 .51 执行位置',
    /覆盖/.test(await page.locator('[data-testid="admin-ops-cli-body"]').innerText()) &&
      (await page.locator('[data-testid="admin-ops-cli-body"]').innerText()).includes('.51'),
  );
  await page.locator('[data-testid="admin-ops-cli-toggle"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="admin-ops-cli-body"]') === null,
    undefined,
    { timeout: 10_000 },
  );
}

/** 详情 Inspector 深链与关闭清理 URL。 */
async function checkDetailDeepLink(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, {
    path: '/admin/ops/center',
    device: 'desktop',
    query: { detail: 'backup' },
  });
  await page.waitForSelector('[data-testid="admin-inspector"]', { timeout: 30_000 });
  checker.check(
    '详情：?detail=backup 打开 Inspector 并包含备份明细分区',
    (await page.locator('[data-testid^="admin-ops-detail-table-"]').count()) >= 1,
  );
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => !new URLSearchParams(window.location.search).has('detail'),
    undefined,
    { timeout: 10_000 },
  );
  checker.check(
    '详情：Esc 关闭并清除 detail 参数',
    (await page.locator('[data-testid="admin-inspector"]').count()) === 0 &&
      (await queryOf(page)).detail === undefined,
  );
}

/** T1 低风险队列：备份动作 → 确认弹窗 → 提交 → 结果条成功。 */
async function checkActionFlow(page, baseUrl, checker) {
  await openOpsCenter(page, baseUrl);
  const backupAction = page.locator('[data-testid="admin-ops-action-backup"]');
  checker.check('操作：数据恢复卡提供「立即备份」低风险动作', (await backupAction.count()) === 1);
  await backupAction.first().click();
  await page.waitForSelector('[data-testid="admin-ops-action-dialog"]', { timeout: 15_000 });
  checker.check(
    '操作确认弹窗：命令 / 影响 / 失败后果 / 审计说明',
    (await page.locator('[data-testid="admin-ops-dialog-command"]').innerText()).includes('ops ') &&
      (await page.locator('[data-testid="admin-ops-dialog-summary"]').innerText()).length > 0 &&
      (await page.locator('[data-testid="admin-ops-dialog-impacts"]').innerText()).includes('审计'),
  );
  await screenshot(page, 'admin-ops-action-dialog-pc.png');
  await page.locator('[data-testid="admin-ops-dialog-confirm"]').click();
  await page.waitForSelector('[data-testid="admin-ops-action-banner"]', { timeout: 20_000 });
  checker.check('操作：提交后结论下方出现结果条', true);
  await page.waitForFunction(
    () => /完成/u.test(document.querySelector('[data-testid="admin-ops-action-title"]')?.textContent ?? ''),
    undefined,
    { timeout: 40_000 },
  );
  checker.check(
    '操作：轮询推进到成功终态（人话摘要）',
    /完成/u.test(await page.locator('[data-testid="admin-ops-action-title"]').innerText()) &&
      /成功/u.test(await page.locator('[data-testid="admin-ops-action-message"]').innerText()),
  );
  await page.locator('[data-testid="admin-ops-action-dismiss"]').click();
  checker.check(
    '操作：关闭结果条',
    (await page.locator('[data-testid="admin-ops-action-banner"]').count()) === 0,
  );
  await screenshot(page, 'admin-ops-action-success-pc.png');
}

/** 失败重放：`?ops-action=fail` 终态失败 → 结果条提供诊断与重放。 */
async function checkFailureReplay(page, baseUrl, checker) {
  await openOpsCenter(page, baseUrl, { 'ops-action': 'fail' });
  await page.locator('[data-testid="admin-ops-action-backup"]').first().click();
  await page.waitForSelector('[data-testid="admin-ops-action-dialog"]', { timeout: 15_000 });
  await page.locator('[data-testid="admin-ops-dialog-confirm"]').click();
  await page.waitForFunction(
    () => /失败/u.test(document.querySelector('[data-testid="admin-ops-action-title"]')?.textContent ?? ''),
    undefined,
    { timeout: 40_000 },
  );
  checker.check(
    '失败：结果条 role=alert 提供重放与诊断入口',
    (await page.locator('[data-testid="admin-ops-action-banner"]').getAttribute('role')) === 'alert' &&
      (await page.locator('[data-testid="admin-ops-action-replay"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-action-detail"]').count()) === 1,
  );
  await page.locator('[data-testid="admin-ops-action-replay"]').click();
  await page.waitForSelector('[data-testid="admin-ops-dialog-replay"]', { timeout: 15_000 });
  checker.check(
    '重放：确认弹窗说明「新请求独立入队、原记录保留」',
    (await page.locator('[data-testid="admin-ops-dialog-replay"]').innerText()).includes('原记录'),
  );
  await page.locator('[data-testid="admin-ops-dialog-cancel"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="admin-ops-action-dialog"]') === null,
    undefined,
    { timeout: 10_000 },
  );
  await screenshot(page, 'admin-ops-action-failed-pc.png');
}

/** 降级态：warn / stale / local / empty 各是一等状态，不伪造绿色或 0。 */
async function checkDegradedStates(page, baseUrl, checker) {
  await openOpsCenter(page, baseUrl, { ops: 'warn' });
  checker.check(
    '降级 warn：中性结论 + 关注项列表 + 主机提示',
    (await page.locator('[data-testid="admin-ops-health"]').getAttribute('data-tone')) !== 'ok' &&
      (await page.locator('[data-testid="admin-ops-issues"]').count()) === 1 &&
      (await page.locator('[data-testid^="admin-ops-issue-"]').count()) >= 1 &&
      (await page.locator('[data-testid="admin-ops-backup-status"]').count()) === 1,
  );

  await openOpsCenter(page, baseUrl, { ops: 'stale' });
  checker.check(
    '降级 stale：快照可能过期是一等状态（黄色提示 + 年龄说明）',
    (await page.locator('[data-testid="admin-ops-stale"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-health-freshness-note"]').count()) === 1,
  );

  await openOpsCenter(page, baseUrl, { ops: 'local' });
  checker.check(
    '降级 local：开发环境本地归档与证书未知都显式说明（不冒充 OSS）',
    (await page.locator('[data-testid="admin-ops-backup"]').innerText()).includes('已校验（位置未提供）') &&
      (await page.locator('[data-testid="admin-ops-releases"]').innerText()).includes('未知（原因未提供）'),
  );

  await openOpsCenter(page, baseUrl, { ops: 'empty' });
  checker.check(
    '降级 empty：状态文件缺失给出可读空态与诊断，不伪造备份/发布数据',
    (await page.locator('[data-testid="admin-ops-center-empty"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-ops-backup"]').count()) === 0 &&
      (await page.locator('[data-testid="admin-ops-center-empty"]').innerText()).includes('ops status --json'),
  );
  await screenshot(page, 'admin-ops-center-empty-pc.png');
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    checker.skip(
      '运维中心 E2E',
      'preview（生产构建无后端）下 /admin 被会话门引导到登录页；本检查依赖 DEV 预览会话与 ops 夹具',
    );
    return;
  }
  const { context, page } = await openPage(browser, checker, { label: 'admin-ops-center', ...canonicalContext('pc') });
  try {
    await checkStructure(page, baseUrl, checker);
    await checkDetailDeepLink(page, baseUrl, checker);
    await checkActionFlow(page, baseUrl, checker);
    await checkFailureReplay(page, baseUrl, checker);
    await checkDegradedStates(page, baseUrl, checker);
  } finally {
    await context.close();
  }
}
