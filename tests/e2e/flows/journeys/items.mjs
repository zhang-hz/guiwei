/**
 * 物品旅程：手动录入（含位置与库存批次）、拍照/相册录入（AI 关闭时明确不可用）、
 * 条码输入 → 家庭商品解析 → 预填保存。
 *
 * 真实数据：位置来自新建的房间/柜子；条码商品经真实 API 写入家庭商品目录后由 UI 扫描命中。
 */

import { css, testId } from '../targets.mjs';

/** 手动添加物品：输入名称、选择真实柜位、登记库存批次并保存。 */
export const addItem = {
  id: 'add-item',
  title: '添加物品（手动 + 位置选择）→ 保存 → 详情',
  description: '添加页手动填写 → 位置选择器（房间/柜子/格位）→ 库存批次 → 保存 → 物品详情与库存卡',
  build(ctx) {
    const { trackedItemName, cabinetName, roomName } = ctx.state;
    return [
      {
        name: '进入添加物品页',
        action: { type: 'goto', path: '/add' },
        assert: { visible: [testId('add-screen'), testId('add-manual-entry')] },
      },
      {
        name: '选择手动填写',
        action: { type: 'click', target: testId('add-manual-entry') },
        assert: { visible: [testId('add-form'), testId('add-name')] },
      },
      {
        name: '填写物品名称',
        action: { type: 'fill', target: testId('add-name'), value: trackedItemName },
      },
      {
        name: '打开位置选择器',
        action: { type: 'click', target: testId('add-location') },
        assert: {
          visible: [testId('add-location-sheet'), testId('add-location-picker')],
          text: [{ target: testId('sheet-dialog'), contains: '选择位置' }],
        },
        screenshot: '位置选择器-房间',
      },
      {
        name: '选择房间',
        action: { type: 'click', target: css('[data-testid^="add-location-room-"]', { filterText: roomName }) },
        assert: { visible: [css('[data-testid^="add-location-cabinet-"]')] },
      },
      {
        name: '选择柜子',
        action: { type: 'click', target: css('[data-testid^="add-location-cabinet-"]', { filterText: cabinetName }) },
        assert: { visible: [css('[data-testid^="add-location-cell-"]')] },
      },
      {
        name: '选择格位并确认',
        action: { type: 'click', target: css('[data-testid^="add-location-cell-"]') },
        assert: { visible: [testId('add-location-confirm')] },
      },
      {
        name: '确认位置选择',
        action: { type: 'click', target: testId('add-location-confirm') },
        assert: {
          hidden: [testId('sheet-dialog')],
          text: [{ target: testId('add-location'), contains: cabinetName }],
        },
      },
      {
        name: '数量改为 2（保留取用余量）',
        action: { type: 'click', target: css('[aria-label="增加数量"]') },
        assert: {
          value: [{ target: css('[data-testid="add-quantity-stepper-control"] input'), equals: '2' }],
        },
      },
      {
        name: '登记库存批次（创建库存卡）',
        action: { type: 'fill', target: testId('add-lot-batch-no-0'), value: `E2E-${ctx.state.deviceStamp}` },
        assert: { visible: [testId('add-lots')] },
      },
      {
        name: '批次数量与物品数量一致',
        action: { type: 'fill', target: testId('add-lot-quantity-0'), value: '2' },
        assert: { text: [{ target: testId('add-lots'), contains: '批次合计 2 / 物品数量 2' }] },
      },
      {
        name: '物品表单（位置 + 库存）',
        action: { type: 'noop' },
        screenshot: '物品表单',
        assert: {
          value: [{ target: testId('add-name'), equals: trackedItemName }],
          text: [{ target: testId('add-lots'), contains: '批次合计 2 / 物品数量 2' }],
        },
      },
      {
        name: '保存并归位',
        action: { type: 'click', target: testId('add-save') },
        assert: { visible: [testId('add-success')] },
      },
      {
        name: '保存成功阶段',
        action: { type: 'waitFor', target: testId('add-success'), timeoutMs: 30_000 },
        assert: {
          custom: [
            async (context) => {
              const page = context.runtime.page;
              const text = await page.getByTestId('add-success').innerText();
              const location = await page.getByTestId('add-success').getAttribute('data-location');
              if (!['inbox', 'placed'].includes(location ?? '')) return `保存成功缺少 data-location：${text}`;
              if (!/已归位|已放入待归位/u.test(text)) return `保存成功文案不符合预期：${text}`;
              return null;
            },
          ],
        },
        screenshot: '保存成功',
      },
      {
        name: '查看刚保存的物品',
        action: { type: 'click', target: testId('add-success-view') },
        assert: { url: { contains: '/items/' } },
      },
      {
        name: '物品详情与库存卡',
        action: { type: 'waitFor', target: testId('item-detail'), timeoutMs: 30_000 },
        screenshot: '物品详情',
        assert: {
          text: [{ target: testId('item-title'), contains: trackedItemName }],
          visible: [testId('inventory-panel'), testId('item-location-text')],
        },
      },
      {
        name: '记录物品 id',
        action: { type: 'rememberUrl', key: 'trackedItemId', pattern: '/items/([^/?#]+)' },
      },
      {
        name: '首页反映真实资产',
        action: { type: 'goto', path: '/' },
        screenshot: '有数据后的首页',
        assert: {
          text: [{ target: testId('home-screen'), contains: trackedItemName }],
          hidden: [css('.setup-guide')],
        },
      },
    ];
  },
};

/** 拍照/相册录入：AI 关闭时必须给出明确不可用说明，保存仍可完成。 */
export const photoAi = {
  id: 'photo-ai',
  title: '相册上传 → 真实 AI 识别预填（usedAI=true）',
  description: '添加页从相册选择真实图片 → 真实 /ai/recognize → 必须 usedAI=true 且表单已预填；失败必须为明确错误（不得自动降级/伪造成功）',
  build(ctx) {
    const { photoItemName } = ctx.state;
    const { page } = ctx.runtime;
    /** 成功必须是真实 AI 草稿；失败必须是明确错误并失败本旅程（degraded/空结果一律 FAIL）。 */
    const assertRealAiRecognition = async () => {
      if (await page.getByTestId('add-recognition-error').isVisible().catch(() => false)) {
        const message = await page
          .getByTestId('add-recognition-error-message')
          .innerText()
          .catch(() => '');
        return 'AI 识别失败（需明确错误；不得用 degraded/手动伪造成功）：' + message;
      }
      if (!(await page.getByTestId('add-form').isVisible().catch(() => false))) {
        return 'AI 识别后未进入预填表单，也未出现明确错误';
      }
      const tone = await page.getByTestId('add-ai-badge').getAttribute('data-tone').catch(() => null);
      if (tone !== 'ai') return 'AI 徽标 data-tone=' + tone + '，不是真实 AI 成功';
      const name = await page.getByTestId('add-name').inputValue().catch(() => '');
      const activeChips = (await page.locator('.chip.is-active').allInnerTexts().catch(() => []))
        .map((entry) => entry.trim())
        .filter(Boolean);
      const activeSwatches = await page.locator('.model-swatch.is-active').count().catch(() => 0);
      // draft 为 nullable 字段集合：名称可为空（AI 无法判断时），但至少一个建议字段/色板必须非空。
      if (name.trim().length === 0 && activeChips.length === 0 && activeSwatches === 0) {
        return 'AI 识别草稿为空（usedAI=true 但无任何非空建议，FAIL）';
      }
      return null;
    };
    return [
      {
        name: '进入添加物品页',
        action: { type: 'goto', path: '/add' },
        assert: { visible: [testId('add-album-entry')] },
      },
      {
        name: '从相册选择一张真实图片',
        action: { type: 'uploadPhoto', target: testId('add-album-entry'), path: '{{photoPath}}' },
        screenshot: '上传后状态',
      },
      {
        name: '等待真实 AI 识别结果或明确错误',
        action: {
          type: 'waitFor',
          target: css('[data-testid="add-form"], [data-testid="add-recognition-error"]'),
          timeoutMs: 60_000,
        },
        screenshot: 'AI 识别状态',
      },
      {
        name: '真实 AI 预填（usedAI=true / 非空）或明确失败',
        action: { type: 'noop' },
        assert: { custom: [assertRealAiRecognition] },
        screenshot: 'AI 预填表单',
      },
      {
        name: '确认名称（AI 草稿可编辑）',
        action: { type: 'fill', target: testId('add-name'), value: photoItemName },
        assert: { value: [{ target: testId('add-name'), equals: photoItemName }] },
      },
      {
        name: '保存照片物品',
        action: { type: 'click', target: testId('add-save') },
        assert: { visible: [testId('add-success')] },
      },
      {
        name: '保存成功阶段',
        action: { type: 'waitFor', target: testId('add-success'), timeoutMs: 30_000 },
        assert: {
          custom: [
            async (context) => {
              const page = context.runtime.page;
              const text = await page.getByTestId('add-success').innerText();
              const location = await page.getByTestId('add-success').getAttribute('data-location');
              if (!['inbox', 'placed'].includes(location ?? '')) return `保存成功缺少 data-location：${text}`;
              if (!/已归位|已放入待归位/u.test(text)) return `保存成功文案不符合预期：${text}`;
              return null;
            },
          ],
        },
        screenshot: '照片物品保存成功',
      },
      {
        name: '查看刚保存的物品',
        action: { type: 'click', target: testId('add-success-view') },
        assert: { url: { contains: '/items/' } },
      },
      {
        name: '照片物品详情',
        action: { type: 'waitFor', target: testId('item-detail'), timeoutMs: 30_000 },
        screenshot: '照片物品详情',
        assert: {
          text: [{ target: testId('item-title'), contains: photoItemName }],
          visible: [testId('item-photo-gallery')],
        },
      },
    ];
  },
};

/** 条码录入：真实家庭商品目录命中后预填并保存。 */
export const barcode = {
  id: 'barcode',
  title: '条码输入 → 商品解析 → 预填保存',
  description: '真实 API 写入家庭商品 → 扫码页手动输入条码 → 命中商品 → 预填添加页 → 保存 → 详情',
  build(ctx) {
    const { barcodeItemName, barcode, deviceStamp } = ctx.state;
    return [
      {
        name: '准备家庭商品（真实 API 写入条码）',
        action: {
          type: 'api',
          method: 'POST',
          path: '/catalog/family-products',
          headers: { 'Idempotency-Key': `e2e-catalog-${deviceStamp}` },
          data: { name: barcodeItemName, barcode, category: 'E2E 测试分类' },
          expectStatus: [200, 201],
        },
      },
      {
        name: '进入扫条码页',
        action: { type: 'goto', path: '/scan' },
        assert: { visible: [testId('scan-screen')] },
      },
      {
        name: '打开手动输入条码',
        action: { type: 'click', target: testId('scan-manual-open') },
        assert: { visible: [testId('scan-manual-sheet'), testId('scan-manual-input')] },
      },
      {
        name: '输入真实条码',
        action: { type: 'fill', target: testId('scan-manual-input'), value: barcode },
      },
      {
        name: '提交条码解析',
        action: { type: 'click', target: testId('scan-manual-submit') },
        assert: {
          visible: [testId('barcode-product-sheet')],
          text: [{ target: testId('barcode-product-name'), contains: barcodeItemName }],
        },
        screenshot: '条码商品对话框',
      },
      {
        name: '确认生成物品进入添加页',
        action: { type: 'click', target: testId('barcode-product-primary') },
        assert: {
          url: { contains: '/add' },
          value: [{ target: testId('add-name'), equals: barcodeItemName }],
        },
        screenshot: '条码预填表单',
      },
      {
        name: '保存条码物品',
        action: { type: 'click', target: testId('add-save') },
        assert: { visible: [testId('add-success')] },
      },
      {
        name: '保存成功阶段',
        action: { type: 'waitFor', target: testId('add-success'), timeoutMs: 30_000 },
        assert: {
          custom: [
            async (context) => {
              const page = context.runtime.page;
              const text = await page.getByTestId('add-success').innerText();
              const location = await page.getByTestId('add-success').getAttribute('data-location');
              if (!['inbox', 'placed'].includes(location ?? '')) return `保存成功缺少 data-location：${text}`;
              if (!/已归位|已放入待归位/u.test(text)) return `保存成功文案不符合预期：${text}`;
              return null;
            },
          ],
        },
        screenshot: '条码物品保存成功',
      },
      {
        name: '查看刚保存的物品',
        action: { type: 'click', target: testId('add-success-view') },
        assert: { url: { contains: '/items/' } },
      },
      {
        name: '条码物品详情',
        action: { type: 'waitFor', target: testId('item-detail'), timeoutMs: 30_000 },
        screenshot: '条码物品详情',
        assert: {
          visible: [testId('item-detail')],
          text: [{ target: testId('item-title'), contains: barcodeItemName }],
        },
      },
    ];
  },
};

