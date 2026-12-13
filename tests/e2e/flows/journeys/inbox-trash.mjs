/**
 * 待归位与回收站旅程：真实创建无位置物品 → 待归位 → 归位；删除 → 恢复 → 再删除 → 彻底删除。
 *
 * 所有写操作经真实 API；回收站彻底删除需要输入物品名二次确认（与真实用户一致）。
 */

import { css, role, testId } from '../targets.mjs';

/** 通用：手动创建一件物品并保存（默认位置为待归位）。 */
function createPlainItemSteps(itemName, { screenshot = false } = {}) {
  return [
    {
      name: '进入添加物品页',
      action: { type: 'goto', path: '/add' },
      assert: { visible: [testId('add-manual-entry')] },
    },
    {
      name: '选择手动填写',
      action: { type: 'click', target: testId('add-manual-entry') },
      assert: { visible: [testId('add-name')] },
    },
    {
      name: '填写物品名称',
      action: { type: 'fill', target: testId('add-name'), value: itemName },
    },
    {
      name: '保存物品',
      action: { type: 'click', target: testId('add-save') },
      assert: { visible: [testId('add-success')] },
    },
    {
      name: '查看刚保存的物品',
      action: { type: 'click', target: testId('add-success-view') },
      assert: { url: { contains: '/items/' } },
    },
    {
      name: '物品详情可见',
      action: { type: 'waitFor', target: testId('item-detail'), timeoutMs: 30_000 },
      ...(screenshot ? { screenshot: '新建物品详情' } : {}),
      assert: { text: [{ target: testId('item-title'), contains: itemName }] },
    },
  ];
}

export const inbox = {
  id: 'inbox',
  title: '待归位 → 移动到格位',
  description: '创建无位置物品 → 待归位列表出现 → 移动到真实柜位 → 列表移除并回执',
  build(ctx) {
    const { pendingItemName } = ctx.state;
    const row = css('[data-testid^="inbox-row-"]', { filterText: pendingItemName });
    return [
      ...createPlainItemSteps(pendingItemName),
      {
        name: '确认物品在待归位',
        action: { type: 'noop' },
        assert: { text: [{ target: testId('item-location-text'), contains: '待归位' }] },
      },
      {
        name: '打开待归位页',
        action: { type: 'goto', path: '/inbox' },
        assert: {
          visible: [testId('inbox-screen'), testId('inbox-list')],
          text: [{ target: testId('inbox-list'), contains: pendingItemName }],
        },
        screenshot: '待归位列表',
      },
      {
        name: '打开移动目标面板',
        action: { type: 'click', target: role('移动', { within: row }) },
        assert: { visible: [testId('inbox-move-sheet')] },
      },
      {
        name: '选择目标房间',
        action: { type: 'click', target: css('[data-testid^="inbox-move-room-"]') },
        assert: { visible: [css('[data-testid^="inbox-move-cabinet-"]')] },
      },
      {
        name: '选择目标柜子',
        action: { type: 'click', target: css('[data-testid^="inbox-move-cabinet-"]') },
        assert: { visible: [css('[data-testid^="inbox-move-cell-"]')] },
      },
      {
        name: '选择真实格位',
        action: { type: 'click', target: css('[data-testid^="inbox-move-cell-"]') },
        assert: { visible: [testId('inbox-move-confirm')] },
      },
      {
        name: '确认移动',
        action: { type: 'click', target: testId('inbox-move-confirm') },
        assert: { hidden: [testId('inbox-move-sheet')] },
        screenshot: '归位回执',
      },
      {
        name: '移动后列表自动刷新（无需手动刷新）',
        action: { type: 'wait', ms: 1500 },
        assert: { notText: [{ target: testId('inbox-screen'), contains: pendingItemName }] },
        screenshot: '移动后待归位列表自动刷新',
      },
    ];
  },
};

/** 物品详情页删除（真实两次点击确认）→ 回收站。 */
function deleteItemSteps() {
  return [
    {
      name: '第一次点击移入回收站',
      action: { type: 'click', target: testId('item-action-delete') },
      assert: { text: [{ target: testId('item-feedback'), contains: '再次点击' }] },
    },
    {
      name: '再次确认移入回收站',
      action: { type: 'click', target: testId('item-action-delete') },
      assert: { visible: [testId('item-deleted-banner')] },
      screenshot: '移入回收站',
    },
  ];
}

export const trash = {
  id: 'trash',
  title: '回收站恢复 / 彻底删除',
  description: '创建物品 → 删除 → 回收站恢复 → 再次删除 → 输入物品名彻底删除',
  build(ctx) {
    const { trashItemName } = ctx.state;
    const trashRow = css('[data-testid^="trash-row-"]', { filterText: trashItemName });
    return [
      ...createPlainItemSteps(trashItemName),
      {
        name: '记录回收站物品 id',
        action: { type: 'rememberUrl', key: 'trashItemId', pattern: '/items/([^/?#]+)' },
      },
      ...deleteItemSteps(),
      {
        name: '打开回收站',
        action: { type: 'goto', path: '/trash' },
        assert: {
          visible: [testId('trash-screen')],
          text: [{ target: testId('trash-list'), contains: trashItemName }],
        },
        screenshot: '回收站列表',
      },
      {
        name: '恢复物品',
        action: { type: 'click', target: css('[data-testid^="trash-restore-"]', { within: trashRow }) },
        assert: {
          visible: [testId('trash-feedback')],
          custom: [
            async (context) => {
              const text = await context.runtime.page.getByTestId('trash-feedback').innerText();
              return /恢复|放入待归位/u.test(text) ? null : `恢复回执文案不符合预期：${text}`;
            },
          ],
        },
        screenshot: '恢复回执',
      },
      {
        name: '恢复后列表自动刷新（无需手动刷新）',
        action: { type: 'wait', ms: 1500 },
        assert: {
          custom: [
            async (context) => {
              const page = context.runtime.page;
              const rows = page.locator('[data-testid^="trash-row-"]', { hasText: trashItemName });
              return (await rows.count()) === 0 ? null : '恢复后回收站仍存在该物品行（列表未自动刷新）';
            },
          ],
        },
        screenshot: '回收站恢复后自动刷新',
      },
      {
        name: '重新打开已恢复物品',
        action: { type: 'goto', path: '/items/{{trashItemId}}' },
        assert: { visible: [testId('item-detail')], text: [{ target: testId('item-title'), contains: trashItemName }] },
      },
      ...deleteItemSteps(),
      {
        name: '回到回收站',
        action: { type: 'goto', path: '/trash' },
        assert: { text: [{ target: testId('trash-list'), contains: trashItemName }] },
      },
      {
        name: '进入彻底删除确认',
        action: { type: 'click', target: css('[data-testid^="trash-purge-"]', { within: trashRow, filterText: '彻底删除' }) },
        assert: { visible: [css('[data-testid^="trash-purge-confirm-"]')] },
      },
      {
        name: '输入物品名确认',
        action: { type: 'fill', target: css('[data-testid^="trash-purge-input-"]'), value: trashItemName },
        screenshot: '彻底删除确认',
      },
      {
        name: '确认彻底删除',
        action: { type: 'click', target: css('[data-testid^="trash-purge-confirm-button-"]') },
        assert: { text: [{ target: testId('trash-feedback'), contains: '彻底' }] },
      },
      {
        name: '彻底删除后列表自动刷新（无需手动刷新）',
        action: { type: 'wait', ms: 1500 },
        assert: {
          custom: [
            async (context) => {
              const page = context.runtime.page;
              const rows = page.locator('[data-testid^="trash-row-"]', { hasText: trashItemName });
              return (await rows.count()) === 0 ? null : '彻底删除后回收站仍存在该物品行（列表未自动刷新）';
            },
          ],
        },
        screenshot: '回收站彻底删除后自动刷新',
      },
    ];
  },
};
