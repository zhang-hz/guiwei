/**
 * 库存与找物旅程：取用 → 盘点 → 真实流水；关键词找物命中。
 *
 * 依赖 add-item 旅程创建的可追踪库存物品（trackedItemId）；缺失时该旅程记为 blocked，
 * 报告会给出前置失败原因，而不是伪造数据继续。
 *
 * `inventory-last-unit` 是产品缺陷探针：真实 API 在把剩余量一次扣到 0 时返回 500，
 * 步骤允许该 500 并把缺陷记录到结果 defects；修复后该步骤的 UI 文案断言会失败，提示更新用例。
 */

import { css, testId } from '../targets.mjs';

export const inventory = {
  id: 'inventory',
  title: '库存取用/盘点 → 流水',
  description: '物品详情库存卡 → 取用 1 件 → 盘点回 2 件 → 库存流水出现 out/adjust 记录',
  build(ctx) {
    const { trackedItemName } = ctx.state;
    return [
      {
        name: '打开库存物品详情',
        action: { type: 'goto', path: '/items/{{trackedItemId}}' },
        when: (state) => Boolean(state.trackedItemId),
        note: 'add-item 未创建可追踪库存物品，无法执行库存旅程',
        assert: {
          visible: [testId('item-detail'), testId('inventory-panel'), testId('inventory-history')],
          text: [{ target: testId('item-title'), contains: trackedItemName }],
        },
        screenshot: '库存物品详情',
      },
      {
        name: '打开取用面板',
        action: { type: 'click', target: testId('inventory-action-take') },
        assert: { visible: [testId('inventory-take-amount'), testId('inventory-take-submit')] },
      },
      {
        name: '填写取用数量',
        action: { type: 'fill', target: testId('inventory-take-amount'), value: '1' },
      },
      {
        name: '取用面板',
        action: { type: 'noop' },
        screenshot: '取用面板',
      },
      {
        name: '提交取用',
        action: { type: 'click', target: testId('inventory-take-submit') },
        assert: {
          visible: [css('[data-testid^="inventory-log-"][data-action="out"]')],
        },
        screenshot: '取用后流水',
      },
      {
        name: '打开盘点面板',
        action: { type: 'click', target: testId('inventory-action-adjust') },
        assert: { visible: [testId('inventory-adjust-note'), testId('inventory-adjust-submit')] },
      },
      {
        name: '逐批盘点数量',
        action: {
          type: 'fill',
          target: css('[data-testid^="inventory-adjust-lot-"], [data-testid="inventory-adjust-remaining"]'),
          value: '2',
        },
      },
      {
        name: '填写盘点原因',
        action: { type: 'fill', target: testId('inventory-adjust-note'), value: 'E2E 盘点：核对剩余数量' },
      },
      {
        name: '提交盘点',
        action: { type: 'click', target: testId('inventory-adjust-submit') },
        assert: {
          count: [{ target: css('[data-testid^="inventory-log-"]'), atLeast: 2 }],
        },
        screenshot: '盘点后流水',
      },
      {
        name: '流水区为 ready 且含取用/盘点',
        action: { type: 'noop' },
        assert: {
          visible: [css('[data-testid="inventory-history"][data-state="ready"]')],
          text: [
            { target: testId('inventory-history'), contains: '取用' },
            { target: testId('inventory-history'), contains: '盘点' },
          ],
        },
      },
    ];
  },
};

/** 取空库存缺陷探针：真实 API 在剩余量减到 0 时 500（items_quantity_check），记录为产品缺陷。 */
export const inventoryLastUnit = {
  id: 'inventory-last-unit',
  title: '库存取空（成功到 0）',
  description: '库存 2 件时一次取用 2 件：成功扣减到 0，页面展示已用完/0 剩余与真实流水（0013 修复后行为）',
  build() {
    return [
      {
        name: '打开库存物品详情',
        action: { type: 'goto', path: '/items/{{trackedItemId}}' },
        when: (state) => Boolean(state.trackedItemId),
        note: 'add-item 未创建可追踪库存物品，无法执行取空验证',
        assert: { visible: [testId('inventory-panel')] },
      },
      {
        name: '打开取用面板',
        action: { type: 'click', target: testId('inventory-action-take') },
        assert: { visible: [testId('inventory-take-amount')] },
      },
      {
        name: '取用全部剩余（2 件）',
        action: { type: 'fill', target: testId('inventory-take-amount'), value: '2' },
      },
      {
        name: '提交取空',
        action: { type: 'click', target: testId('inventory-take-submit') },
        assert: {
          text: [{ target: testId('item-detail'), contains: '已取用 2 件，剩余 0 件' }],
        },
        screenshot: '取空成功（剩余 0）',
      },
      {
        name: '取空后确认已用完（面板已自动关闭）',
        action: { type: 'noop' },
        screenshot: '库存为 0 的物品详情',
        assert: {
          visible: [testId('inventory-panel')],
          hidden: [testId('sheet-dialog')],
          text: [
            { target: testId('inventory-panel'), contains: '已用完' },
            { target: testId('inventory-panel'), contains: '0 / 2' },
          ],
        },
      },
    ];
  },
};

export const findItem = {
  id: 'find',
  title: '找物 AI 解析/回答（usedAI=true）+ 关键词命中',
  description: '找物页用 AI 模式提出自然语言问题 → 必须出现真实 AI 回答与命中（无 fallback/keyword/degraded）→ 再切关键词核验',
  build(ctx) {
    const { trackedItemName } = ctx.state;
    const { page } = ctx.runtime;
    /** AI 回答必须非空，且不得出现 fallback/degraded 错误卡片。 */
    const assertAiAnswer = async () => {
      if (await page.getByTestId('find-ai-error').isVisible().catch(() => false)) {
        const message = await page.getByTestId('find-ai-error').innerText().catch(() => '');
        return 'AI 找物失败（不允许 keyword/degraded 伪装成功）：' + message;
      }
      const answer = await page.getByTestId('find-ai-answer').innerText().catch(() => '');
      if (!answer.trim()) return 'AI 回答为空';
      const badge = await page.getByTestId('find-ai-badge').getAttribute('data-tone').catch(() => null);
      if (badge !== 'ai') return 'AI 徽标 data-tone=' + badge + '，不是真实 AI 结果';
      return null;
    };
    return [
      {
        name: '进入找物页并切换 AI 模式',
        action: { type: 'goto', path: '/find' },
        when: (state) => Boolean(state.trackedItemId),
        note: 'add-item 未创建物品，找物没有可命中的真实数据',
        assert: { visible: [testId('find-screen'), testId('find-search')] },
      },
      {
        name: '切换到 AI 检索',
        action: { type: 'click', target: testId('find-mode-ai') },
        assert: { visible: [testId('find-mode-ai')] },
      },
      {
        name: '输入自然语言问题',
        action: { type: 'fill', target: { by: 'label', value: '搜索' }, value: '我的' + trackedItemName + '放在哪里？' },
      },
      {
        name: '提交 AI 检索',
        action: { type: 'press', key: 'Enter' },
      },
      {
        name: '等待真实 AI 回答或明确错误',
        action: {
          type: 'waitFor',
          target: css('[data-testid="find-ai-card"], [data-testid="find-ai-error"]'),
          timeoutMs: 60_000,
        },
        screenshot: 'AI 找物回答',
      },
      {
        name: 'AI 结果必须 usedAI=true 且回答非空（不得回退关键词）',
        action: { type: 'noop' },
        assert: {
          visible: [testId('find-ai-card')],
          hidden: [testId('find-ai-error')],
          custom: [assertAiAnswer],
        },
        screenshot: 'AI 找物结果',
      },
      {
        name: 'AI 命中真实物品',
        action: { type: 'noop' },
        assert: {
          count: [{ target: css('[data-testid^="find-result-"]'), atLeast: 1 }],
          text: [{ target: testId('find-results'), contains: trackedItemName }],
        },
      },
      {
        name: '切换到关键词检索',
        action: { type: 'click', target: testId('find-mode-keyword') },
      },
      {
        name: '输入物品名',
        action: { type: 'fill', target: { by: 'label', value: '搜索' }, value: trackedItemName },
      },
      {
        name: '提交关键词搜索',
        action: { type: 'press', key: 'Enter' },
        assert: {
          visible: [testId('find-results')],
          text: [{ target: testId('find-results'), contains: trackedItemName }],
        },
        screenshot: '关键词命中',
      },
      {
        name: '命中卡可进入物品详情',
        action: { type: 'noop' },
        assert: {
          count: [{ target: css('[data-testid^="find-result-deeplink-"]'), atLeast: 1 }],
        },
      },
      {
        name: '命中卡展示真实位置',
        action: { type: 'noop' },
        assert: {
          count: [{ target: css('[data-testid^="find-result-"]'), atLeast: 1 }],
          text: [{ target: testId('find-results'), contains: '带我去' }],
        },
      },
    ];
  },
};
