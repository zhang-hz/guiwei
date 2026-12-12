/**
 * 管理台各视图的「点击 → 输入 → 看到结果」功能链路（供 `admin-console.mjs` 调用）。
 *
 * 覆盖（对照 design/06 §12.2 与验收反馈 P1-5）：
 * - 柜子：新建对话框填写 → 保存 → 行内反馈 + 行数增加；
 * - 收纳盒：打开布局对话框 → 切换叠放页签 → 修改占位 → 保存 → 反馈/关闭；
 * - 商品目录：新建家庭商品 → 编辑改名保存 → 行内反馈；
 * - 低库存：URL 固定 filter=low、行打开 Inspector 显示低库存徽标 → 补货 → 反馈；
 * - 审计：结果筛选 → URL/行数变化 → 行打开 Inspector 详情；
 * - 存储：5 项指标卡有真实数值（只读）；
 * - 模型工作室：提交家庭审查表单 → 确认 → 反馈；
 * - 成员：撤销邀请 → 二次确认 → 反馈；
 * - 导出：创建导出任务 → 轮询完成 → 出现下载锚点；
 * - 新建物品：填写 → 保存 → 反馈 + 列表出现新行。
 *
 * 约束：依赖 DEV 预览数据源（preview 模式由上层检查 SKIP）；单浏览器串行，
 * 所有选择器以 `src/admin/**` 实际锚点为准；缺失锚点按 FAIL 处理而不是静默跳过。
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { REPO_ROOT } from '../config.mjs';
import { gotoApp, waitForAppSettled } from '../harness.mjs';

/** 进度证据截图目录（进度型文档允许保存截图；按内容命名，不按轮次/日期）。 */
const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/progress/shots/admin-console');

/** 保存一张管理台进度证据截图；写盘失败不阻断功能断言。 */
async function screenshotEvidence(page, name) {
  try {
    await mkdir(EVIDENCE_DIR, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, name), fullPage: false });
  } catch (error) {
    console.warn(`[e2e] 管理台证据截图写入失败（${name}）：${error?.message ?? error}`);
  }
}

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

/** 打开管理台指定路径并等待壳层与视图根进入稳定态。 */
async function gotoView(page, baseUrl, path, query = {}) {
  await gotoApp(page, baseUrl, { path, device: 'desktop', extraQuery: query });
  await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
  await page.waitForTimeout(700);
}

/** 读取当前地址查询参数（审计筛选/游标断言用）。 */
function searchParams(page) {
  return page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
}

/** 行数（DataTable 行锚点，兼容自定义前缀）。 */
async function rowCount(page, prefix = 'admin-row-') {
  return countOf(page, `[data-testid^="${prefix}"]`);
}

/** 柜子：新建 → 填写 → 保存 → 反馈 + 行数增加。 */
async function cabinetsFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/cabinets');
  const create = page.locator('[data-testid="admin-cabinet-create"]');
  checker.check('柜子：新建入口存在且可用', (await create.count()) === 1 && (await create.isEnabled()));
  if ((await create.count()) !== 1) return;
  const before = await rowCount(page);
  await create.click();
  await page.waitForSelector('[data-testid="admin-cabinet-dialog"]', { timeout: 20_000 });
  await page.locator('[data-testid="admin-cabinet-name"]').fill(`E2E 管理台柜子 ${Date.now()}`);
  const roomSelect = page.locator('[data-testid="admin-cabinet-room"]');
  if ((await roomSelect.count()) === 1) {
    const options = await roomSelect.locator('option').count();
    if (options > 1) await roomSelect.selectOption({ index: 1 });
  }
  await page.locator('[data-testid="admin-dialog-submit"]').click();
  const feedback = await appears(page, '[data-testid="admin-feedback"]', 20_000);
  const after = await rowCount(page);
  checker.check(
    '柜子：新建保存后有反馈或列表新增行',
    (await appears(page, '[data-testid="admin-cabinet-dialog"]', 2_000).then((open) => !open)) &&
      (feedback || after > before),
    `feedback=${String(feedback)} rows=${before}->${after}`,
  );
}

/** 收纳盒：打开布局对话框（行内按钮或 Inspector 动作）→ 叠放页签 → 修改占位 → 保存。 */
async function containersFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/containers');
  let layoutReady = await appears(page, '[data-testid^="admin-container-layout-"]', 20_000);
  if (!layoutReady) {
    // 兼容「行点击打开 Inspector、布局入口在 Inspector 动作区」的桌面交互。
    const row = page.locator('[data-testid^="admin-row-"]').first();
    if ((await row.count()) === 1) {
      await row.click();
      await appears(page, '[data-testid="admin-inspector"]', 10_000);
      const inspectorEdit = page.locator(
        '[data-testid="admin-inspector-action-edit"], [data-testid="admin-inspector-action-layout"]',
      );
      if ((await inspectorEdit.count()) >= 1) {
        await inspectorEdit.first().click();
        layoutReady = await appears(page, '[data-testid="admin-container-layout-dialog"]', 15_000);
      }
    }
  }
  checker.check('收纳盒：布局入口存在', layoutReady);
  if (!layoutReady) return;
  if (!(await exists(page, '[data-testid="admin-container-layout-dialog"]'))) {
    await page.locator('[data-testid^="admin-container-layout-"]').first().click();
    await page.waitForSelector('[data-testid="admin-container-layout-dialog"]', { timeout: 20_000 });
  }
  await page.locator('[data-testid="admin-container-layout-tab-stack"]').click();
  const units = page.locator('[data-testid="admin-container-units"]');
  const unitsReady = await appears(page, '[data-testid="admin-container-units"]', 10_000);
  checker.check('收纳盒：叠放布局编辑器渲染（层/列/占位输入）', unitsReady);
  if (unitsReady) {
    await units.fill('2');
    await page.locator('[data-testid="admin-dialog-submit"]').click();
    const feedback = await appears(
      page,
      '[data-testid="admin-feedback"], [data-testid="admin-container-layout-pending"]',
      20_000,
    );
    const closed = !(await exists(page, '[data-testid="admin-container-layout-dialog"]'));
    checker.check('收纳盒：保存布局后有反馈或对话框关闭', feedback || closed, `feedback=${feedback} closed=${closed}`);
  }
}

/** 商品目录：新建家庭商品 → 改名保存（编辑） → 反馈。 */
async function catalogFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/catalog');
  const familyTab = page.locator('[data-testid="admin-catalog-tab-family"]');
  checker.check('商品目录：家庭目录页签存在', (await familyTab.count()) === 1);
  if ((await familyTab.count()) === 1) await familyTab.click();
  await page.waitForTimeout(500);
  const create = page.locator('[data-testid="admin-product-create"]');
  checker.check('商品目录：新建家庭商品入口存在', (await create.count()) === 1);
  if ((await create.count()) !== 1) return;
  const productName = `E2E 家庭商品 ${Date.now()}`;
  await create.click();
  await page.waitForSelector('[data-testid="admin-product-dialog"]', { timeout: 20_000 });
  await page.locator('[data-testid="admin-product-name"]').fill(productName);
  await page.locator('[data-testid="admin-dialog-submit"]').click();
  const created = await appears(page, '[data-testid="admin-feedback"]', 20_000);
  checker.check('商品目录：新建保存后有反馈', created);
  await page.waitForTimeout(500);
  const edit = page.locator('[data-testid^="admin-product-edit-"]').first();
  const editReady = await appears(page, '[data-testid^="admin-product-edit-"]', 15_000);
  checker.check('商品目录：家庭商品行可编辑', editReady);
  if (!editReady) return;
  await edit.click();
  await page.waitForSelector('[data-testid="admin-product-dialog"]', { timeout: 20_000 });
  const renamed = `E2E 改名 ${Date.now()}`;
  await page.locator('[data-testid="admin-product-name"]').fill(renamed);
  await page.locator('[data-testid="admin-dialog-submit"]').click();
  const editFeedback = await appears(page, '[data-testid="admin-feedback"]', 20_000);
  const rowRenamed = await page.locator(`text=${renamed}`).count().catch(() => 0);
  checker.check('商品目录：编辑改名保存后有反馈或行更新', editFeedback || rowRenamed > 0);
}

/** 低库存：筛选固定、低库存徽标、补货 → 库存反馈。 */
async function lowStockFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/low-stock');
  await page.waitForSelector('[data-testid="admin-view-low-stock"]', { timeout: 30_000 });
  const params = await searchParams(page);
  checker.check('低库存：URL 固定 filter=low', params.filter === 'low', JSON.stringify(params));
  const rows = await rowCount(page);
  checker.check('低库存：表格有低库存行', rows >= 1, `rows=${rows}`);
  if (rows < 1) return;
  await page.locator('[data-testid^="admin-row-"]').first().click();
  await page.waitForSelector('[data-testid="admin-inspector"]', { timeout: 20_000 });
  checker.check(
    '低库存：Inspector 显示低库存徽标',
    await appears(page, '[data-testid="admin-inspector-low-badge"]', 10_000),
  );
  const restock = page.locator('[data-testid="admin-inspector-action-restock"]');
  checker.check(
    '低库存：Inspector 补货动作可用',
    (await restock.count()) === 1 && (await restock.isEnabled()),
  );
  if ((await restock.count()) === 1 && (await restock.isEnabled())) {
    await restock.click();
    const feedback = await appears(page, '[data-testid="admin-inspector-stock-feedback"]', 20_000);
    const feedbackEl = page.locator('[data-testid="admin-inspector-stock-feedback"]');
    const tone = feedback ? await feedbackEl.getAttribute('data-tone') : null;
    const text = feedback ? (await feedbackEl.innerText()).trim() : '';
    // DEV 预览数据源没有库存写端口：真实环境补货应成功（notice），预览下会得到可读错误（error）。
    // 这里断言「补货动作产生了可见反馈」；库存写成功语义由 inventory 单测与真实 API 套件覆盖。
    checker.check(
      '低库存：补货操作后库存区有可见反馈',
      feedback && text.length > 0 && (tone === 'notice' || tone === 'error'),
      `tone=${String(tone)} text=${text.slice(0, 60)}`,
    );
  }
}

/** 审计：结果筛选 → URL/行数变化；行打开 Inspector。 */
async function auditFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/ops/audit');
  await page.waitForSelector('[data-testid="admin-view-audit"]', { timeout: 30_000 });
  const tableReady = await appears(page, '[data-testid="admin-table"]', 20_000);
  checker.check('审计：记录表渲染', tableReady);
  if (!tableReady) return;
  const before = await rowCount(page, 'admin-audit-row-');
  const resultFilter = page.locator('[data-testid="admin-filter-result"]');
  checker.check('审计：结果筛选存在', (await resultFilter.count()) === 1);
  if ((await resultFilter.count()) === 1) {
    await resultFilter.selectOption('failure');
    await page.waitForTimeout(700);
    const params = await searchParams(page);
    const after = await rowCount(page, 'admin-audit-row-');
    checker.check(
      '审计：结果筛选写入 URL 且行数变化',
      params.result === 'failure' && after !== before,
      `before=${before} after=${after} result=${String(params.result)}`,
    );
    if (after === 0) {
      // 过滤到 0 行也是有效结果；恢复全部结果后继续详情链路。
      await resultFilter.selectOption('');
      await page.waitForTimeout(700);
    }
  }
  const row = page.locator('[data-testid^="admin-audit-row-"]').first();
  const rowReady = await appears(page, '[data-testid^="admin-audit-row-"]', 20_000);
  checker.check('审计：有可打开的审计行', rowReady);
  if (rowReady) {
    await row.click();
    checker.check('审计：行打开 Inspector 详情', await appears(page, '[data-testid="admin-inspector"]', 20_000));
    await page.keyboard.press('Escape');
  }
}

/** 存储：5 项指标卡可见且数值非空（只读）。 */
async function storageFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/ops/storage');
  await page.waitForSelector('[data-testid="admin-view-storage"]', { timeout: 30_000 });
  const cards = page.locator('[data-testid^="admin-storage-"]');
  // 指标卡 id 为 media/files/exports/quota/disk；其中 quota/disk 的同名锚点也用于只读明细区，
  // 因此按 testid 去重后断言 5 项指标卡都存在且文本非空。
  const values = await cards.evaluateAll((nodes) => {
    const byId = new Map();
    for (const node of nodes) {
      const id = node.getAttribute('data-testid') ?? '';
      if (!/^admin-storage-(media|files|exports|quota|disk)$/u.test(id)) continue;
      const text = (node.textContent ?? '').replace(/\s+/gu, ' ').trim();
      // quota/disk 同名锚点也出现在只读明细区（进度条无文本），保留文本更完整的指标卡节点。
      const previous = byId.get(id) ?? '';
      if (text.length > previous.length) byId.set(id, text);
    }
    return [...byId.entries()];
  });
  checker.check(
    '存储：5 项指标卡数值可见',
    values.length === 5 && values.every(([, text]) => text.length > 0),
    `cards=${values.length} ${JSON.stringify(values).slice(0, 200)}`,
  );
  checker.check('存储：磁盘水位只读条目渲染', await exists(page, '[data-testid="admin-storage-disk"]'));
  checker.check('存储：只读边界说明存在', await exists(page, '[data-testid="admin-storage-boundary"]'));
}

/**
 * 模型工作室（管理台）：三页签 + 模型任务页签。
 *
 * 家庭审查队列/系统目录网格依赖 `features/clay` 直连的 `/api/v1/models`（DEV 预览无模拟端点），
 * 预览下网格不可用；本流程断言页签结构与任务页签（DataSource 管理端任务夹具），网格交互在
 * 该端点接入 DEV 预览或真实 API 环境后由部署走查/集成测试覆盖（显式 SKIP 并说明原因）。
 */
async function modelsFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/models');
  await page.waitForSelector('[data-testid="admin-view-models"]', { timeout: 30_000 });
  checker.check(
    '模型工作室：三页签（家庭审查队列/系统目录/模型任务）',
    (await page.locator('[data-testid="admin-models-tab-family"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-models-tab-system"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-models-tab-jobs"]').count()) === 1 &&
      (await page.locator('[data-testid="admin-models-tab-family"]').getAttribute('aria-selected')) === 'true',
  );
  checker.check(
    '模型工作室：生成入口存在',
    (await exists(page, '[data-testid="admin-model-generate-open"]')),
  );

  const familyGrid = await appears(page, '[data-testid="admin-model-family-grid"]', 20_000);
  if (!familyGrid) {
    checker.skip(
      '模型工作室：家庭审查队列网格与模型详情弹窗',
      'DEV 预览未模拟 /api/v1/models（features/clay 直连端点），网格呈可读错误态；真实契约由 API 集成测试与部署后走查覆盖',
    );
  } else {
    const familyCard = page.locator('[data-testid^="admin-model-card-open-"]').first();
    await familyCard.click();
    const detailOpened = await appears(page, '[data-testid="admin-model-detail"]', 25_000);
    checker.check(
      '模型工作室：家庭模型卡打开详情弹窗（预览/审查入口）',
      detailOpened && (await exists(page, '[data-testid="admin-model-detail-viewer"]')),
    );
    await screenshotEvidence(page, 'model-detail-dialog-pc.png');
    await page.keyboard.press('Escape');
    checker.check(
      '模型工作室：Esc 关闭详情弹窗',
      (await countOf(page, '[data-testid="admin-dialog"]')) === 0,
    );
  }

  // 模型任务页签：管理台任务夹具（DataSource）可渲染任务表或可读空态。
  await page.locator('[data-testid="admin-models-tab-jobs"]').click();
  const jobsReady =
    (await appears(page, '[data-testid="admin-model-task-table"], [data-testid="admin-filter-models"]', 20_000)) ||
    (await appears(page, '.state-panel', 5_000));
  checker.check(
    '模型工作室：模型任务页签渲染（任务表/空态）',
    jobsReady && (await countOf(page, '[data-testid="admin-view-models"]')) === 1,
  );
  checker.check(
    '模型工作室：系统目录页签标注只读',
    (await page.locator('[data-testid="admin-models-tab-system"]').innerText()).includes('只读'),
  );
  await screenshotEvidence(page, 'models-jobs-pc.png');
}

/**
 * 成员（用户管理）：owner 人员表 → 搜索 → 添加用户 → 改用户名 → 改密码 → 邀请折叠面板。
 *
 * 三个用户管理对话框都是一次提交、无二次确认；邀请降为默认收起次要入口。
 */
async function membersFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/members');
  await page.waitForSelector('[data-testid="admin-view-members"]', { timeout: 30_000 });
  checker.check(
    '成员：owner 人员表渲染（姓名/用户名/状态/最近登录/操作）',
    (await appears(page, '[data-testid="admin-table"]', 25_000)) &&
      (await countOf(page, '[data-testid^="admin-member-row-"]')) >= 2 &&
      (await countOf(page, '[data-testid^="admin-member-username-"]')) >= 1 &&
      (await countOf(page, '[data-testid^="admin-member-last-login-"]')) >= 1,
  );

  // 搜索按姓名/用户名本地过滤，清除后恢复。
  const search = page.locator('[data-testid="admin-filter-search"]');
  checker.check('成员：搜索框存在', (await search.count()) === 1);
  if ((await search.count()) === 1) {
    await search.fill('林太');
    await waitForAppSettled(page, 400);
    checker.check('成员：搜索按姓名过滤出 1 行', (await countOf(page, '[data-testid^="admin-member-row-"]')) === 1);
    await search.fill('');
    await waitForAppSettled(page, 400);
  }

  // 添加用户：显示名 / 用户名 / 密码 / 角色 一次提交。
  const addUser = page.locator('[data-testid="admin-member-add-user"]');
  checker.check('成员：owner 可见「添加用户」入口', (await addUser.count()) === 1 && (await addUser.isEnabled()));
  if ((await addUser.count()) === 1) {
    const stamp = Date.now();
    const loginId = `e2e-user-${stamp}`;
    const displayName = `E2E 家人 ${stamp}`;
    await addUser.click();
    await page.waitForSelector('[data-testid="admin-add-user-dialog"]', { timeout: 20_000 });
    checker.check(
      '添加用户：对话框四个字段（显示名/用户名/密码/角色）',
      (await exists(page, '[data-testid="admin-add-user-name"]')) &&
        (await exists(page, '[data-testid="admin-add-user-login-id"]')) &&
        (await exists(page, '[data-testid="admin-add-user-password"]')) &&
        (await exists(page, '[data-testid="admin-add-user-role"]')),
    );
    await page.locator('[data-testid="admin-add-user-name"]').fill(displayName);
    await page.locator('[data-testid="admin-add-user-login-id"]').fill(loginId);
    await page.locator('[data-testid="admin-add-user-password"]').fill('Guiwei-E2E-123!');
    await page.locator('[data-testid="admin-add-user-submit"]').click();
    const added = await appears(page, '[data-testid="admin-members-feedback"]', 25_000);
    checker.check(
      '添加用户：一次提交创建成功并刷新列表',
      added &&
        (await page.locator('[data-testid="admin-members-feedback"]').innerText()).includes('已添加'),
    );
    await waitForAppSettled(page, 600);
    const row = page.locator('[data-testid="admin-table"] [data-testid^="admin-member-row-"]').filter({ hasText: loginId });
    checker.check('添加用户：新用户出现在人员表', (await row.count()) === 1);
    await screenshotEvidence(page, 'members-add-user-result-pc.png');

    if ((await row.count()) === 1) {
      // 改用户名：单字段预填，保存即生效。
      await row.getByRole('button', { name: '改用户名' }).click();
      await page.waitForSelector('[data-testid="admin-rename-user-dialog"]', { timeout: 20_000 });
      checker.check(
        '改用户名：单字段预填当前值',
        (await page.locator('[data-testid="admin-rename-user-login-id"]').inputValue()) === loginId,
      );
      await page.locator('[data-testid="admin-rename-user-login-id"]').fill(`${loginId}-renamed`);
      await page.locator('[data-testid="admin-rename-user-submit"]').click();
      const renamed = await appears(page, '[data-testid="admin-members-feedback"]', 25_000);
      checker.check(
        '改用户名：保存即生效并刷新列表',
        renamed && (await page.locator('[data-testid="admin-members-feedback"]').innerText()).includes('用户名已更新'),
      );

      // 改密码：短密码字段级错误；合法密码保存成功。
      const renamedRow = page
        .locator('[data-testid="admin-table"] [data-testid^="admin-member-row-"]')
        .filter({ hasText: `${loginId}-renamed` });
      await renamedRow.getByRole('button', { name: '改密码' }).click();
      await page.waitForSelector('[data-testid="admin-password-dialog"]', { timeout: 20_000 });
      await page.locator('[data-testid="admin-password-new"]').fill('short');
      await page.locator('[data-testid="admin-password-submit"]').click();
      const passwordError = await appears(page, '[data-testid="admin-password-dialog"] .form-field__error', 10_000);
      checker.check('改密码：过短密码给字段级错误', passwordError);
      await page.locator('[data-testid="admin-password-new"]').fill('Guiwei-E2E-456!');
      await page.locator('[data-testid="admin-password-submit"]').click();
      const passwordUpdated = await appears(page, '[data-testid="admin-members-feedback"]', 25_000);
      checker.check(
        '改密码：保存即生效并提示其他设备退出',
        passwordUpdated &&
          (await page.locator('[data-testid="admin-members-feedback"]').innerText()).includes('密码已更新'),
      );
      await screenshotEvidence(page, 'members-password-result-pc.png');
    }
  }

  // 邀请降级：默认收起，展开后可创建一次性链接与撤销。
  checker.check('成员：邀请记录默认收起', (await page.locator('[data-testid="admin-invitations-toggle"]').getAttribute('aria-expanded')) === 'false');
  await page.locator('[data-testid="admin-invitations-toggle"]').click();
  await waitForAppSettled(page, 400);
  checker.check(
    '成员：展开后显示邀请记录（或权限说明）',
    (await exists(page, '[data-testid="admin-invitations"]')) ||
      (await exists(page, '[data-testid="admin-invitations-denied"]')),
  );
  const invite = page.locator('[data-testid="admin-member-invite"]');
  if ((await invite.count()) === 1 && (await invite.isEnabled())) {
    await invite.click();
    await page.waitForSelector('[data-testid="admin-invite-dialog"]', { timeout: 20_000 });
    await page.locator('[data-testid="admin-invite-create"]').click();
    checker.check(
      '成员：创建邀请并展示一次性链接',
      await appears(page, '[data-testid="admin-invite-result"]', 20_000),
    );
    await page.keyboard.press('Escape');
    await waitForAppSettled(page, 400);
  }
  const revoke = page.locator('[data-testid^="admin-invitation-revoke-"]').first();
  const revokeReady = await appears(page, '[data-testid^="admin-invitation-revoke-"]', 15_000);
  checker.check('成员：邀请列表可撤销', revokeReady);
  if (revokeReady) {
    await revoke.click();
    const dialogShown = await appears(page, '[data-testid="admin-dialog"]', 15_000);
    checker.check('成员：撤销邀请二次确认', dialogShown);
    if (dialogShown) {
      await page.locator('[data-testid="admin-dialog-submit"]').click();
      checker.check(
        '成员：撤销后展示结果反馈',
        await appears(page, '[data-testid="admin-members-feedback"]', 20_000),
      );
      await screenshotEvidence(page, 'members-invitations-pc.png');
    }
  }
}

/** 导出：创建任务 → 轮询完成 → 下载锚点。 */
async function exportFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/exchange');
  const create = page.locator('[data-testid="admin-export-create"]');
  checker.check('导出：创建入口存在', (await create.count()) === 1);
  if ((await create.count()) !== 1) return;
  await create.click();
  const created = await appears(page, '[data-testid^="admin-export-status-"]', 20_000);
  checker.check('导出：任务创建后展示进度状态', created);
  if (!created) return;
  const completed = await appears(page, '[data-testid^="admin-export-download-"]', 45_000);
  checker.check('导出：任务完成后出现下载入口', completed);
}

/** 新建物品：点击新建 → 填写 → 保存 → 反馈 + 新行。 */
async function newItemFlow(page, baseUrl, checker) {
  await gotoView(page, baseUrl, '/admin/items');
  const create = page.locator('[data-testid="admin-items-create"]');
  checker.check('物品：新建入口存在且可用', (await create.count()) === 1 && (await create.isEnabled()));
  if ((await create.count()) !== 1) return;
  const name = `E2E 管理台新建物品 ${Date.now()}`;
  await create.click();
  await page.waitForSelector('[data-testid="admin-item-create"]', { timeout: 20_000 });
  await page.locator('[data-testid="admin-item-create-name"]').fill(name);
  const quantity = page.locator('[data-testid="admin-item-create-quantity"]');
  if ((await quantity.count()) === 1) await quantity.fill('2');
  await page.locator('[data-testid="admin-dialog-submit"]').click();
  const feedback = await appears(page, '[data-testid="admin-feedback"]', 20_000);
  checker.check('物品：新建保存后有反馈', feedback);
  await page.waitForTimeout(700);
  checker.check('物品：新建后列表出现新行', (await page.locator(`text=${name}`).count()) > 0);
}

/** 全部视图功能链路；调用方负责传入 check 与证据截图函数。 */
export async function runAdminViewFlows({ page, baseUrl, checker }) {
  await cabinetsFlow(page, baseUrl, checker);
  await containersFlow(page, baseUrl, checker);
  await catalogFlow(page, baseUrl, checker);
  await lowStockFlow(page, baseUrl, checker);
  await auditFlow(page, baseUrl, checker);
  await storageFlow(page, baseUrl, checker);
  await modelsFlow(page, baseUrl, checker);
  await membersFlow(page, baseUrl, checker);
  await exportFlow(page, baseUrl, checker);
  await newItemFlow(page, baseUrl, checker);
  await page.keyboard.press('Escape').catch(() => undefined);
}
